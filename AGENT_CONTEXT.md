# AGENT_CONTEXT.md

Last updated: 2026-12-18

## Overview
QuantDesk Aegis — evidence-first BTC perpetual research, paper-trading, and deliberately gated live-execution system on Hyperliquid. Replaces the earlier browser-only synthetic prediction-market simulator. Goal tested: whether $10 can realistically compound to $100 (historical backtest yes, multi-year; 2025–26 out-of-sample only 1.27×; no guarantees).

## Stack
- Python 3.11+ (tested 3.14): pandas, numpy, requests; `hyperliquid-python-sdk` + `eth-account` only for CLI live execution; pytest for tests.
- Frontend: vanilla HTML/CSS/JS + hand-rolled SVG charts (`index.html`, `styles.css`, `app.js`). No build step. Fonts: Newsreader, Plus Jakarta Sans, JetBrains Mono.
- Local server: stdlib `ThreadingHTTPServer`, binds `127.0.0.1` (default port 8765; 8765 may be blocked on this machine — use `--port 8787`).
- GitHub: public repo `shubhambelbase/quantdesk-aegis` (branch `main` = code; branch `paper-state` = CI paper state + static dashboard). GitHub Actions `.github/workflows/paper.yml` runs paper cycles every 15 min; GitHub Pages serves `paper-state` `/` at https://shubhambelbase.github.io/quantdesk-aegis/.

## Repo Layout
- `quantdesk/config.py` — paths, `StrategyParams`, `CANONICAL`, `FEE_RATE=0.00065`, `live_environment()` (env-driven live flags). `PORT` from `QUANTDESK_PORT`.
- `quantdesk/strategy.py` — `build_features`, `latest_signal`, `explain_row`, `describe_strategy`, `rsi` (edge cases fixed), `sma`. Signal columns are emitted on the signal day; `weight` is shifted by 1 day for next-day execution (no lookahead).
- `quantdesk/backtest.py` — `MarketArrays`, `run_backtest`, `build_full_report` (canonical, constrained $10-min, benchmark, subperiods, yearly, sensitivity, cost stress, MC, pattern lab). Trades execute at UTC daily open from prior completed daily signal; min-order rule uses `>= min_order` with epsilon.
- `quantdesk/market.py` — Hyperliquid public API (`EXCHANGE_URLS`, `hl_info`, `fetch_live_market`, `market_snapshot_dict`, `LiveMarket`), completed daily candles only, paginated hourly funding (~9,720 points).
- `quantdesk/broker.py` — `PaperBroker` (all-in fee at mark, MTM, funding from `last_funding_ms`, $10 min order, reset, persistence), `plan_live_order` (HOLD/OPEN/CLOSE/SCALE/FLIP/SKIP with $10 min + `szDecimals` truncation), `HyperliquidBroker`, `execute_live_plan`, `live_readiness`.
- `quantdesk/live.py` — `compute_live_signal`, `get_market_cached` (TTL 600s), `run_paper_cycle` (stores `recent_features` 180d + `latest_market.recent_daily`), `reset_paper`, `live_execute` (CLI only).
- `quantdesk/activity.py` — `ActivityLog(path, max_entries=800)`: thread-safe JSONL append log (`runtime/paper_activity.jsonl`), loads existing entries, trims file, `recent(limit)` newest-first, never raises on write errors.
- `quantdesk/server.py` — dashboard server + paper `Engine` (cycle every 900s, pause/resume persisted in `runtime/engine_state.json`, catches/logs cycle errors into `engine.last_error`/`last_cycle`). Engine methods `log`, `set_enabled`, `start`, `pause`, `run_cycle(force_market, trigger=auto|manual|refresh|reset|start)`, `reset_and_run`, `loop`; every cycle logs `cycle_start`, `market_check` (cache vs fresh, mark/bid/ask), `signal` + `signal_reason`, `funding`, `paper_trade` or `no_trade`, `cycle_done`; start/pause/reset/errors also logged (`engine_online`, `engine_start_change`, `engine_pause`, `cycle_error`, `account_reset*`); also mirrored to console. GET `/api/health`, `/api/dashboard` (incl. `activity: {entries (latest 200), total, file}`), `/api/backtest`, `/api/paper`, `/api/live/status`. POST `/api/paper/run`, `/api/paper/reset` (body `{"confirm":"RESET"}`), `/api/engine/refresh`, `/api/engine/start`, `/api/engine/pause`; all POSTs require header `X-QuantDesk: 1`. Errors return JSON `{ok:false,error}` with 400/403/409/500/502. Static whitelist `/`, `/index.html`, `/styles.css`, `/app.js`. **No live-order endpoint, no key handling.**
- `quantdesk/runner.py` — `run_standalone_cycle(network, state_dir, starting_equity=100.0, activity_max=8000, force_market=False, reset=False)`: one non-interactive cycle for CI/cron using `Engine` with custom state paths; seeds `engine_state.json` enabled=true; respects saved `{enabled:false}` (returns `paused=True`, no log/state change); returns `{ok, paused, error, result, engine}` instead of raising on cycle failure.
- `quantdesk/report.py` — `build_report(state_dir, repo, run_url, activity_limit=120)`, `render_html(report)` (self-contained static page: inline SVG equity curve, KPIs, daily signal, position/costs, activity log, trades, skipped, risk notes; auto-refresh 5 min), `summary_markdown(report)`. No secrets; paper only.
- `quantdesk/cli.py` — `download-data`, `backtest`, `signal`, `paper` (`--loop`, `--interval`, `--reset`), `paper-cycle` (`--state-dir`, `--starting-equity` default 100, `--activity-max` default 8000, `--refresh`, `--reset`; exits 1 on failed cycle), `static-report` (`--state-dir`, `--out`, `--json-out`, `--summary-out`, `--repo`, `--run-url`, `--activity-limit`), `live-status`, `live-execute` (`--confirm-live`), `serve` (`--host`, `--port`, `--no-engine`, `--network`, `--open`).
- `quantdesk/data.py`, `metrics.py`, `montecarlo.py`, `patterns.py` — data loading/download (Binance Vision), performance metrics, block-bootstrap MC (seed 20261218), pattern lab (FutureWarning fixed).
- `tests/test_quantdesk.py` — 18 pytest tests (indicators, no-lookahead, accounting, min-order skips, live planner/gates, metrics, MC, patterns, activity-log persistence/cap, engine cycle/pause/error logging, standalone $100 cycle + pause + static report, failure logging without fabricating account state).
- `.github/workflows/paper.yml` — schedule `4,19,34,49 * * * *` (offset from top of hour; originally `*/15 * * * *`, changed 2026-12-18 ~14:00 UTC because GitHub delayed/dropped the :00/:15/:30/:45 slots under load) + `workflow_dispatch` inputs `reset` (bool) and `starting_equity` (default 100); `concurrency: quantdesk-paper`; `permissions: contents: write`; restores `state/*` from `paper-state` via `git show FETCH_HEAD:state/...`; runs `paper-cycle`; always publishes `runtime/{paper_state.json,paper_activity.jsonl,engine_state.json}` -> `state/*` and static report -> `index.html` + `state/paper_status.json` on `paper-state` via built-in `GITHUB_TOKEN`; writes job summary; marks run failed if cycle failed. Fresh Hyperliquid fetch each run (~20s); no trading secrets.
- `.gitignore` — excludes `runtime/`, caches, `.env`, `site/`, unused `snaplytics.io_photo_*.jpg`.
- `index.html` / `styles.css` / `app.js` — editorial dashboard tabs: Overview, Performance, Strategy & Signal, Paper Desk, Live & Risk. Loads `/api/dashboard` + `/api/backtest`; Paper Desk controls: Start/Pause auto trading, Run once now, Refresh live data, Reset account. Paper Desk also has **Activity log** card (`#paper-activity`, day separators, newest-first entries with time/tag/message, scrollable, total + file path) rendered by `renderPaperActivity()` from `dashboard.activity.entries`. Fetch wrapper has 45–90s timeouts, non-JSON/offline/AbortError handling, JSON error surfacing, visible status line (running/paused/offline/busy/error), persistent engine error banner, render errors routed to global alert; 60s auto-refresh paused while actions run. Charts SVG with crosshair tooltips.
- `live.py`: `get_market_cached(..., info=None)` fills `info["source"]` (`cache`/`network`) and `info["age_s"]`; `run_paper_cycle(..., starting_equity=10.0)` and `reset_paper(..., starting_equity=10.0)` accept starting equity only used when creating a fresh account (local default stays $10; CI passes $100).
- `server.py` `Engine(..., starting_equity=10.0, activity_max=800, interval_s=900, standalone=False)` passes starting equity to `run_paper_cycle`/`reset_paper` and uses `self.interval_s` in loop/wake; standalone CI runs skip `Engine.loop`.
- `README.md`, `.env.example`, `requirements.txt`, `start.bat` (one-click launcher: port 8787, opens browser), `AGENT_CONTEXT.md`.
- Reference-only images `snaplytics.io_photo_*.jpg` (not used by app).

## Data & State
- `data/raw/BTCUSDT_um_1h_2019_2026.csv` — real Binance USD-M BTCUSDT hourly bars, 60,624 rows, 2020-01-01 → 2026-11-30 (cached).
- `data/raw/BTCUSDT_funding_2019_2026.csv` — real funding history, 7,578 rows.
- `data/backtest_result.json` — real report generated 2026-12-18T11:42Z (~380 KB compact via server).
- `runtime/paper_state.json` — paper account $10 flat, `last_target_date` 2026-12-18, latest signal FLAT as of 2026-12-17 (price 44,828; EMA10 46,547 < EMA30 53,391; SMA100 71,721; RSI 30.1; rv 0.668; funding pct 46.3%). Mark ~$44,491.
- `runtime/hyperliquid_market_cache.json` — public market cache (10-min TTL).
- `runtime/paper_activity.jsonl` — persistent JSONL activity log (startup, price checks, signals, funding, trades/skips, cycle done/errors, pause/start/reset); bounded 800 entries; served newest-first in `/api/dashboard.activity`.
- `runtime/engine_state.json` — auto-trading enabled flag (true as of last restart).

## Strategy (CANONICAL)
- Daily completed UTC candles. Long: EMA10 > EMA30 and close > SMA100 → `signal=+1`. Tactical short: EMA10 < EMA30 and close < SMA100 and 7-day funding percentile (365d history) ≥ 0.80 → `signal=-0.5`. Else 0.
- `scale = clip(0.60 / rv60, 0.25, 1.5)`; target weight for next day = `signal * scale`, rounded 4dp. Fees 0.045% taker + 0.020% slippage = 0.065%/side. Funding applied hourly in paper, 8h history in backtest.

## Results (from current `data/backtest_result.json`)
- Canonical $10: $211.56 (21.16×), CAGR 55.5%, vol 41.3%, Sharpe 1.27, Sortino 1.39, Calmar 1.62, max DD −34.3%, 1,210 trades, 38 closed episodes, win rate 50%, PF 6.90, fees $6.33, funding $39.67, first hit $100 2024-02-14 (day 1,505).
- Constrained $10-min: $244.29 (24.43×), CAGR 58.8%, Sharpe 1.33, max DD −34.8%, 119 trades (path luck, not edge).
- Benchmark buy & hold: 8.28× ($82.79), max DD −76.7%.
- Subperiods: Train 2020-22 3.43× (CAGR 50.9%, DD −30.8%); Validation 2023-24 4.85× (CAGR 120.2%, DD −34.3%); Out-of-sample 2025-26 1.27× (CAGR 13.5%, Sharpe 0.56, DD −25.3%).
- Yearly canonical: 2020 +196.9%, 2021 +28.3%, 2022 −9.9%, 2023 +143.5%, 2024 +99.0%, 2025 −11.5%, 2026 +43.8%.
- MC 5,000 paths/21d blocks: P(hit $100) 1y 0.06%, 2y 2.08%, 3y 13.24%, 5y 52.24%; 5y median $89.85, p10 $26.77, p90 $335.60, median DD −38.3%.
- Cost stress: 0.045% 21.57×, base 0.065% 21.16×, 0.120% 20.05×, 0.250% 17.67×. Sensitivity all positive (EMA 8/24 18.09×, 12/36 17.41×, SMA50 20.89×/DD −53.5%, SMA200 14.77×, 45% vol 12.52×, 1.0× cap 11.43×, long-only 17.47×, 70% funding gate 20.20×).
- Pattern lab: only Uptrend, Downtrend, Funding top quintile used; engulfing/doji/RSI mean reversion etc. diagnostic only.

## Live Execution Gates (CLI-only)
- `live-execute` dry run by default. `execute=True` needs all four readiness checks: `HL_ACCOUNT_ADDRESS`, `HL_API_PRIVATE_KEY` (agent wallet, never master), `LIVE_TRADING_CONFIRMED=YES_I_ACCEPT_RISK`, no `runtime/KILL`; plus `QUANTDESK_LIVE_EXECUTE_TOKEN` non-empty; CLI passes `execute=True` only with `--confirm-live`. `HL_NETWORK` defaults to `testnet`.
- Planner sets cross leverage `ceil(1.5)=2`, 1% slippage market orders, $10 minimum on open/increase/flip legs, reduce-only for closes/scale-downs.
- **NOT tested against a real/testnet exchange account**: no credentials/funds available in workspace. Testnet faucet requires prior mainnet deposit.

## Commands
- Install: `pip install -r requirements.txt`
- Serve: double-click `start.bat` (port 8787, opens browser) or `python -m quantdesk.cli serve --port 8787 --open` (optional `--no-engine`)
- Backtest: `python -m quantdesk.cli backtest` (regenerate report if strategy/backtest/market code changes)
- Paper local: `python -m quantdesk.cli paper [--reset|--loop]`
- Paper CI one cycle: `python -m quantdesk.cli paper-cycle --state-dir runtime --starting-equity 100 --activity-max 8000 [--reset]`
- Static report: `python -m quantdesk.cli static-report --state-dir runtime --out out/index.html [--json-out out/status.json] [--repo owner/repo] [--run-url URL] [--summary-out path]`
- GitHub manual run: `gh workflow run paper.yml -R shubhambelbase/quantdesk-aegis [-f reset=true -f starting_equity=100]`; inspect `gh run list -R ... --workflow paper.yml`; disable/enable with `gh workflow disable|enable paper.yml -R ...`.
- Tests: `python -m pytest tests -q` (last run: 18 passed, 2026-12-18)
- Checks: `node --check app.js`, `python -m py_compile quantdesk/*.py`

## Status
- Complete as of 2026-12-18: strategy, real-data backtest report, paper broker/engine, Hyperliquid public data, local dashboard, gated live CLI, persistent activity log + Paper Desk Activity log card, GitHub Actions paper automation ($100, real prices, no real orders), static GitHub Pages report, tests (18 pass), README, env template, requirements.
- Local verified: start.bat launches server on 8787 + opens browser (`serve --open`); server GET/POST endpoints (/api/engine/pause|start persisted in runtime/engine_state.json, reset requires {"confirm":"RESET"}, 403 without X-QuantDesk); dashboard screenshots incl. Paper Desk controls and Activity log (1440px/500px); activity log persists across restarts. Local runtime paper account stays at $10 flat (target 2026-12-18), separate from CI.
- GitHub verified 2026-12-18: public repo `shubhambelbase/quantdesk-aegis` pushed (main branch); workflow `Paper trading (real prices, no real orders)` active; manual runs 50297621776 (first run, created $100 account in 44s), 50297865474 (33s), 50298397672 (36s, current action majors `actions/checkout@v7` / `actions/setup-python@v7` and `github.event.inputs` env), 50298726806 (34s, `reset=true` + `starting_equity=100` reset account at 12:50:04 UTC and ran a cycle) all succeeded. Restore step read state on runs 2-4; publish step pushed linear commits to `paper-state`; state branch holds `state/{paper_state.json,paper_activity.jsonl,engine_state.json,paper_status.json}` + `index.html`; activity log 30 entries after 4 runs (logs are append-only across resets); latest paper state $100 flat, created 2026-12-18T12:50:04Z, FLAT signal (candle 2026-12-17 for 2026-12-18), mark ~$44.40k, fresh Hyperliquid fetch each run (~4-9s in CI).
- GitHub Pages: enabled on `paper-state` branch `/`, HTTPS; https://shubhambelbase.github.io/quantdesk-aegis/ returned HTTP 200, title "QuantDesk Aegis - Paper Account"; headless screenshots verified at 1440px and 500px. Auto-refresh meta 300s; Pages rebuild triggered by each state-branch push.
- Scheduled cron `4,19,34,49 * * * *` is configured (UTC). GitHub's scheduler is best-effort and busiest at the top of the hour, where docs say runs can be delayed or dropped; as of 13:52 UTC on 2026-12-18 no `schedule`-event run had fired yet for the original `*/15 * * * *` cron (manual dispatches all succeeded), so the schedule was moved off the quarter-hours and remains to be confirmed by observing a scheduled run. Pause by disabling workflow or setting `state/engine_state.json` enabled=false; reset via manual dispatch with `reset=true`. No secrets beyond default GITHUB_TOKEN (contents: write); no live-order path in workflow.
- Known limitations: live orders untested against exchange; live fills not reconciled to paper ledger; paper timing depends on GitHub cron being on time; public repo exposes strategy and paper results; 24h of paper trading is not statistical evidence; headless screenshots <500px wide on Windows crop at Chrome's minimum window width (not a layout bug).
- Next steps: let the scheduled workflow run for days/weeks and review activity/trades; if live trading is ever considered, run `live-status` then dry-run `live-execute` on testnet, verify plan/leverage/order responses, add fill logging/reconciliation, and keep live execution separate from the paper workflow.
