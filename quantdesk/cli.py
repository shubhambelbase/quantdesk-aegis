"""Command-line interface for QuantDesk Aegis.

Every command except `live-execute` is read-only, paper-only, or local.
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

from .config import BACKTEST_PATH, DATA_DIR, PAPER_PATH, PORT


def cmd_download(args: argparse.Namespace) -> int:
    from .data import download_dataset

    manifest = download_dataset(force=args.force)
    print(json.dumps(manifest, indent=2))
    return 0


def cmd_backtest(args: argparse.Namespace) -> int:
    from .backtest import build_full_report
    from .data import load_dataset

    print("Loading cached Binance Vision BTCUSDT data...", flush=True)
    ds = load_dataset()
    print(f"Running walk-forward backtest, sensitivity, cost stress, Monte Carlo on {len(ds.bars)} hourly bars...", flush=True)
    report, *_ = build_full_report(ds)
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(report, indent=2), encoding="utf-8")
    s = report["summary"]
    print(f"Wrote {out}")
    print(json.dumps(s, indent=2))
    return 0


def cmd_signal(args: argparse.Namespace) -> int:
    from .live import get_market_cached

    market, sig = get_market_cached(args.network, ttl_s=0 if args.refresh else 600)
    print(f"BTC mark ${market.mark:,.2f} on Hyperliquid {args.network} at {market.fetched_at_ms}")
    print(json.dumps(sig, indent=2))
    return 0


def cmd_paper(args: argparse.Namespace) -> int:
    from .live import reset_paper, run_paper_cycle

    if args.reset:
        state = reset_paper(args.network)
        print(f"Paper account reset: ${state['equity']:.2f}, flat.")
        if not args.loop:
            return 0
    if args.loop:
        print(f"Paper loop started (Ctrl+C to stop); interval {args.interval}s. Default venue data: mainnet.")
        while True:
            try:
                res = run_paper_cycle(args.network)
                p, sig = res["paper"], res["signal"]
                print(
                    f"[{p['updated_at']}] mark ${p['mark']:,.2f} | signal {sig['stance']} target {sig['target_weight']:+.3f} "
                    f"| paper equity ${p['equity']:.2f} ({p['position_side']} {p['position_weight']:+.2f}x) "
                    f"| exec {res['execution'].get('executed')}",
                    flush=True,
                )
            except Exception as exc:  # keep the loop alive on transient network errors
                print(f"[error] {type(exc).__name__}: {exc}", flush=True)
            time.sleep(max(60, args.interval))
    else:
        res = run_paper_cycle(args.network)
        p, sig = res["paper"], res["signal"]
        print(f"Signal: {sig['stance']} | target weight {sig['target_weight']:+.3f} | as of {sig['as_of']} | for {sig['for_date']}")
        print(f"Rationale: {sig['rationale']}")
        print(f"Paper equity ${p['equity']:.2f} | position {p['position_side']} {p['units']:.6f} BTC (${p['position_notional']:.2f}) | fees ${p['fees_paid']:.4f} | funding ${p['funding_paid']:.4f}")
        if res["execution"].get("executed"):
            print("Trade:", json.dumps(res["execution"]["trade"]))
        elif res["execution"].get("reason"):
            print("No trade:", res["execution"]["reason"])
    return 0


def cmd_paper_cycle(args: argparse.Namespace) -> int:
    """One non-interactive paper cycle for cron / GitHub Actions."""
    from .runner import run_standalone_cycle

    out = run_standalone_cycle(
        network=args.network,
        state_dir=Path(args.state_dir),
        starting_equity=args.starting_equity,
        activity_max=args.activity_max,
        force_market=args.refresh,
        reset=args.reset,
    )
    if out.get("paused"):
        print("Auto paper trading is paused (engine_state.json enabled=false); skipping this scheduled cycle.")
        return 0
    if not out.get("ok"):
        print(f"Paper cycle failed: {out.get('error')}")
        return 1
    res = out["result"]
    p, sig = res["paper"], res["signal"]
    print(
        f"[{p['updated_at']}] mark ${p['mark']:,.2f} | signal {sig['stance']} target {sig['target_weight']:+.3f} "
        f"| paper equity ${p['equity']:.2f} (started ${p['starting_equity']:.2f}, {p['position_side']} {p['position_weight']:+.2f}x) "
        f"| exec {res['execution'].get('executed')}"
    )
    if res["execution"].get("trade"):
        print("Trade:", json.dumps(res["execution"]["trade"]))
    elif res["execution"].get("reason"):
        print("No trade:", res["execution"]["reason"])
    return 0


def cmd_static_report(args: argparse.Namespace) -> int:
    """Render the static GitHub Pages report and optional step summary."""
    from .report import build_report, render_html, summary_markdown

    rep = build_report(
        state_dir=Path(args.state_dir),
        repo=args.repo or None,
        run_url=args.run_url or None,
        activity_limit=args.activity_limit,
    )
    html_text = render_html(rep)
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(html_text, encoding="utf-8")
    print(f"Wrote {out} ({len(html_text):,} chars)")
    if args.json_out:
        jp = Path(args.json_out)
        jp.parent.mkdir(parents=True, exist_ok=True)
        jp.write_text(json.dumps(rep, indent=2), encoding="utf-8")
        print(f"Wrote {jp}")
    if args.summary_out:
        sp = Path(args.summary_out)
        sp.parent.mkdir(parents=True, exist_ok=True)
        with sp.open("a", encoding="utf-8") as fh:
            fh.write(summary_markdown(rep))
        print(f"Appended summary to {sp}")
    if rep.get("ok"):
        a = rep["account"]
        print(f"Paper equity ${a['equity']:.2f} ({a['position_side']} {a['position_weight']:+.2f}x) from ${a['starting_equity']:.2f}; activity entries shown: {len(rep.get('activity') or [])}")
    else:
        print(rep.get("message") or "No paper state yet.")
    return 0


def cmd_live_status(args: argparse.Namespace) -> int:
    from .broker import live_readiness

    r = live_readiness(args.network)
    print(json.dumps(r, indent=2))
    return 0


def cmd_live_execute(args: argparse.Namespace) -> int:
    from .live import live_execute

    result = live_execute(network=args.network, execute=bool(args.confirm_live))
    print(json.dumps(result, indent=2))
    if not result.get("ok"):
        return 2
    if not args.confirm_live:
        print("\nDRY RUN ONLY. No order was sent. Review the plan, then re-run with --confirm-live and all env gates set.")
    return 0


def cmd_serve(args: argparse.Namespace) -> int:
    from .server import serve

    serve(host=args.host, port=args.port, engine=not args.no_engine, network=args.network, open_browser=bool(args.open))
    return 0


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="quantdesk", description="QuantDesk Aegis — evidence-based BTC perp research, paper trading, gated live execution.")
    sub = p.add_subparsers(dest="command", required=True)

    d = sub.add_parser("download-data", help="Download real Binance USD-M BTCUSDT 1h + funding history (2019-2026).")
    d.add_argument("--force", action="store_true", help="Re-download even if cached CSVs exist.")
    d.set_defaults(func=cmd_download)

    b = sub.add_parser("backtest", help="Run the full walk-forward report (fees, slippage, real funding) and write JSON.")
    b.add_argument("--out", default=str(BACKTEST_PATH))
    b.set_defaults(func=cmd_backtest)

    s = sub.add_parser("signal", help="Fetch Hyperliquid live data and print the current actionable daily signal.")
    s.add_argument("--network", choices=["mainnet", "testnet"], default="mainnet")
    s.add_argument("--refresh", action="store_true")
    s.set_defaults(func=cmd_signal)

    pp = sub.add_parser("paper", help="Run one paper-trading cycle (or loop / reset) using Hyperliquid data.")
    pp.add_argument("--network", choices=["mainnet", "testnet"], default="mainnet")
    pp.add_argument("--loop", action="store_true")
    pp.add_argument("--interval", type=int, default=900)
    pp.add_argument("--reset", action="store_true")
    pp.set_defaults(func=cmd_paper)

    pc = sub.add_parser("paper-cycle", help="Run one non-interactive paper cycle (for cron / GitHub Actions); writes state + activity log.")
    pc.add_argument("--network", choices=["mainnet", "testnet"], default="mainnet")
    pc.add_argument("--state-dir", default=str(Path(__file__).resolve().parent.parent / "runtime"))
    pc.add_argument("--starting-equity", type=float, default=100.0, help="Starting paper equity used only when no saved account exists (default 100).")
    pc.add_argument("--activity-max", type=int, default=8000, help="How many activity entries to retain (default 8000 for scheduled runs).")
    pc.add_argument("--refresh", action="store_true", help="Force a fresh market fetch (scheduled runs already fetch fresh).")
    pc.add_argument("--reset", action="store_true", help="Reset the saved paper account to starting equity first.")
    pc.set_defaults(func=cmd_paper_cycle)

    sr = sub.add_parser("static-report", help="Render the static paper-account HTML page + JSON summary (for GitHub Pages).")
    sr.add_argument("--state-dir", default=str(Path(__file__).resolve().parent.parent / "runtime"))
    sr.add_argument("--out", required=True, help="HTML output path.")
    sr.add_argument("--json-out", default=None, help="Optional compact JSON summary output path.")
    sr.add_argument("--summary-out", default=None, help="Append a Markdown summary to this path (e.g. GITHUB_STEP_SUMMARY).")
    sr.add_argument("--repo", default=None, help="owner/repo for links.")
    sr.add_argument("--run-url", default=None, help="Workflow run URL for links.")
    sr.add_argument("--activity-limit", type=int, default=120)
    sr.set_defaults(func=cmd_static_report)

    ls = sub.add_parser("live-status", help="Show live-trading readiness checklist (no secrets printed).")
    ls.add_argument("--network", choices=["mainnet", "testnet"], default=None)
    ls.set_defaults(func=cmd_live_status)

    le = sub.add_parser("live-execute", help="Plan a live rebalance; dry run unless --confirm-live AND all gates are set.")
    le.add_argument("--network", choices=["mainnet", "testnet"], default=None)
    le.add_argument("--confirm-live", action="store_true", help="Explicitly request signed order execution (still gated by env).")
    le.set_defaults(func=cmd_live_execute)

    sv = sub.add_parser("serve", help="Run the local dashboard + paper engine (binds 127.0.0.1).")
    sv.add_argument("--host", default="127.0.0.1")
    sv.add_argument("--port", type=int, default=PORT)
    sv.add_argument("--no-engine", action="store_true")
    sv.add_argument("--network", choices=["mainnet", "testnet"], default="mainnet")
    sv.add_argument("--open", action="store_true", help="Open the dashboard in the default browser once the server is listening.")
    sv.set_defaults(func=cmd_serve)
    return p


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    return int(args.func(args) or 0)


if __name__ == "__main__":
    sys.exit(main())
