# QuantDesk Aegis

An evidence-first BTC perpetual-futures research and paper-trading desk, with **deliberately gated** real-money execution on Hyperliquid.

The question it was built to test: *can a small $10 account realistically compound to $100?* The honest short answer: it happened in a real-data 2020–2026 backtest, mainly in 2023–2024, with a −34% drawdown — and the 2025–2026 out-of-sample window returned only 1.27×. It is a multi-year, high-variance possibility, **not a promise**. Read [Results and limitations](#results-and-limitations) before risking anything.

> This is research software, not financial advice. Perpetual futures can lose more than the margin posted. Run on testnet first. Only risk money you can afford to lose entirely.

---

## What is in the box

| Piece | What it does |
| --- | --- |
| `quantdesk/strategy.py` | `Aegis BTC Trend + Funding Squeeze`: daily EMA10/30 + SMA100 long regime, volatility-targeted sizing (60% annualised, scales clipped 0.25×–1.5×), half-size tactical short only when downtrend + 7-day funding percentile ≥ 80%. |
| `quantdesk/backtest.py` | Hourly-execution walk-forward backtest on real Binance USD-M BTCUSDT data, charging 0.045% taker + 0.02% slippage per side and real historical funding. Also runs subperiods, yearly returns, parameter sensitivity, cost stress and a $10-minimum-order constrained model. |
| `quantdesk/montecarlo.py` | 21-day block-bootstrap illustration of $10 → $100 odds (5,000 paths). Illustrative only. |
| `quantdesk/patterns.py` | Event-study "pattern lab" (candlesticks, RSI regimes, trend regimes, funding quintiles). Most patterns showed no reliable edge after fees; only regimes feeding the live strategy are marked *Used*. |
| `quantdesk/market.py` | Hyperliquid public API client: L2 book/mid, completed UTC daily candles, paginated hourly funding history. No keys needed. |
| `quantdesk/broker.py` | `PaperBroker` (persistent $10 paper account with fees, hourly funding, $10 minimum order rule) and `HyperliquidBroker` / `plan_live_order` for gated live execution. |
| `quantdesk/live.py` | Live signal from completed daily candles, paper cycle, cached market fetch, and the CLI-only `live_execute` path. |
| `quantdesk/activity.py` | Persistent activity log (`ActivityLog`): appends JSON lines to `runtime/paper_activity.jsonl` (bounded to 800 entries), newest-first reads for the dashboard, never lets a log failure break a cycle. |
| `quantdesk/server.py` | Local dashboard + paper engine on `127.0.0.1`. **No live-order endpoint and no key handling.** |
| `quantdesk/runner.py` | Non-interactive single-cycle runner for cron / GitHub Actions (`run_standalone_cycle`), custom state directory, configurable starting equity (default $100 for CI; local server stays $10). |
| `quantdesk/report.py` | Static status report generator: reads paper state + activity log and renders one self-contained HTML page (inline SVG equity curve, activity log, trades) plus a JSON summary and Actions step summary. |
| `.github/workflows/paper.yml` | GitHub Actions paper automation: every 15 minutes, restores state from `paper-state`, runs one paper cycle on Hyperliquid public data, publishes state + static dashboard back to `paper-state`. No secrets, no live orders. |
| `index.html`, `styles.css`, `app.js` | Editorial dashboard: Overview, Performance, Strategy & Signal, Paper Desk, Live & Risk. Vanilla JS/SVG charts, no build step. |
| `tests/test_quantdesk.py` | 18 focused tests: indicators, no-lookahead alignment, cost/funding/minimum-order accounting, skip/flip planning, live gates, metrics, Monte Carlo determinism, pattern output, activity-log persistence/cap, engine logging of cycles/pause/errors, standalone $100 cycle/pause/static report, failure logging. |

Canonical strategy parameters live in `quantdesk/config.py` (`CANONICAL = StrategyParams()`):

- Long: `EMA10 > EMA30` **and** `close > SMA100` → weight `+scale`
- Short: `EMA10 < EMA30` **and** `close < SMA100` **and** 7-day funding percentile (365-day window) ≥ 80% → weight `−0.5 × scale`
- Otherwise flat.
- `scale = clip(60% / 60-day realised vol, 0.25, 1.5)` (daily closes, annualised). Max leverage 1.5×.
- All-in modelled cost: 0.065% per side; funding applied on held notional.

---

## Quick start

Requirements: Python 3.11+ (tested on 3.14), Node only for `node --check` / dashboard dev.

### Easiest way (Windows)

**Double-click `start.bat`** in the project folder. It checks Python, installs any missing packages on first run, starts the paper engine server on `http://127.0.0.1:8787`, and opens the dashboard in your browser. Keep the black console window open; press `Ctrl+C` (or close it) to stop. If port 8787 is unavailable, run `set QUANTDESK_PORT=8899` in that window or edit `PORT=` in `start.bat`.

### Manual way (any OS)

```powershell
pip install -r requirements.txt

# Local dashboard + paper engine (auto-runs a cycle every 15 min) and opens the browser
python -m quantdesk.cli serve --port 8787 --open
```

If `--open` is omitted, visit `http://127.0.0.1:8787` manually. Use `--no-engine` for a dashboard-only server with no background paper cycles.

The server binds `127.0.0.1` only. Open the Performance and Strategy tabs for the evidence, the Paper Desk to run a cycle manually / refresh live data / reset the paper account, and Live & Risk for the execution gates and disclosures.

### CLI reference

```powershell
python -m quantdesk.cli download-data      # refresh cached real Binance USD-M data (optional; CSVs are already cached)
python -m quantdesk.cli backtest           # regenerate data/backtest_result.json (real report consumed by the UI)
python -m quantdesk.cli signal             # print the current actionable Hyperliquid signal
python -m quantdesk.cli paper              # run one paper cycle
python -m quantdesk.cli paper --loop       # paper loop (default 900s)
python -m quantdesk.cli paper --reset      # reset paper account to $10 flat
python -m quantdesk.cli live-status        # show live readiness checklist (no secrets printed)
python -m quantdesk.cli live-execute       # plan live rebalance; DRY RUN unless also --confirm-live and all gates pass
python -m quantdesk.cli serve --no-engine  # dashboard only, no background paper cycles
python -m quantdesk.cli paper-cycle --state-dir runtime --starting-equity 100     # one non-interactive cycle (CI/cron); writes state + activity log
python -m quantdesk.cli static-report --state-dir runtime --out site/index.html  # render static status page from saved state
```

### Tests and checks

```powershell
python -m pytest tests -q
python -m py_compile quantdesk/*.py
node --check app.js
```

---

## Data

- Research data: **real Binance USD-M Futures BTCUSDT** hourly bars 2020-01-01 → 2026-11-30 (60,624 bars) and funding history (7,578 8-hour points), cached in `data/raw/` from Binance Vision.
- Live/paper data: **Hyperliquid public API** (mainnet by default): BTC perp L2 mid, completed UTC daily candles, hourly funding. The in-progress daily candle is excluded. Cold fetch takes ~20s because funding history is paginated; the server caches the market for 10 minutes (`runtime/hyperliquid_market_cache.json`).

## Paper trading

`runtime/paper_state.json` starts at $10 flat and follows the exact daily signal:

- Marks to Hyperliquid mid and charges 0.065% all-in cost on traded notional (on the mark price).
- Applies real Hyperliquid hourly funding to held notional from the last applied funding timestamp (paid on longs, received on shorts when funding is positive).
- Executes the daily target once per UTC day on the first cycle at/after the day's open (if the engine is running). If the engine was offline, the fill is at the first available mark, not the open price.
- Enforces Hyperliquid's **$10 minimum order value**: openings/increases/flips below $10 are skipped and recorded; a reduce-only close to flat is always allowed. On a $10 account, lot rounding (`szDecimals=5`) can push a 1.0× target just below $10 notional and the order is skipped — this is realistic exchange friction, not a bug.
- History points, trades, skipped orders and the latest signal/feature snapshot (last 180 days) are persisted for the dashboard.

Paper results are a forward discipline check on live data. They are not a second backtest and cannot validate future returns.

### Paper Desk controls

- **Start auto trading / Pause auto trading** — the button toggles automatic 15-minute paper cycles. The choice is saved to `runtime/engine_state.json` and restored on server restart. Starting runs one cycle immediately. Paused means no automatic cycles, but "Run once now" still works.
- **Run once now** — runs one manual paper cycle on cached market data, whether auto trading is running or paused.
- **Refresh live data** — clears the market cache, re-fetches Hyperliquid candles + funding (can take ~20s), then runs a cycle.
- **Reset account** — asks for confirmation, resets to $10 flat and clears history.

Errors are surfaced visibly: failed actions show the specific error in the status line and keep the last engine error in a red banner above the KPIs; requests have 45–90s timeouts; if the local server is stopped the dashboard says so instead of silently failing. A failed cycle leaves the recorded paper state intact. If buttons are disabled with "Auto trading off (--no-engine)", the server was started with `--no-engine`; restart without that flag.

### Activity log — what the engine is actually doing

Every cycle writes a plain-English trail, shown in the **Activity log** card on the Paper Desk and appended to **`runtime/paper_activity.jsonl`** (one JSON object per line; keep the last 800 entries; also mirrored to the server console window). Each entry has a UTC time, a level (`info`, `trade`, `warn`, `error`) and a tag. A normal cycle produces:

| Tag | What it records |
| --- | --- |
| `ENGINE ONLINE` / `ENGINE START` / `ENGINE PAUSE` | Server/engine startup, Start auto trading, Pause auto trading. |
| `CYCLE START` | Cycle number and trigger: automatic, manual run, refresh, reset, or start. |
| `PRICE CHECK` | BTC mid/bid/ask checked, whether it came from a fresh Hyperliquid fetch or a cached snapshot and how old the cache is. |
| `SIGNAL` + `WHY` | The completed daily candle used, stance, target weight, close vs SMA100, EMA10 vs EMA30, 7-day funding percentile, vol scale, RSI14, and the strategy's plain-language rationale. |
| `FUNDING` | Funding paid/received on held notional, or that $0 was charged because the account is flat / no new hourly funding timestamp arrived. |
| `PAPER TRADE` | Simulated order filled: action (OPEN/CLOSE/SCALE/FLIP), from/to weight, price, BTC size, notional, fee and equity after. |
| `NO TRADE` | Why nothing traded: target date already evaluated today, position already matches, or order skipped/blocked (amber tag; e.g. below the $10 minimum or drift below threshold). |
| `CYCLE DONE` / `CYCLE ERROR` | Cycle duration, outcome, equity, position and mark, next automatic check time — or the exact error if the cycle failed (red tag, also kept in the error banner). |
| `ACCOUNT RESET` / `RESET DONE` | Reset requested and completed. |

The dashboard refreshes the log every 60 seconds, and immediately after any action or manual run. Entries survive page reloads and server restarts. Example lines:

```text
12:23:46 UTC  PRICE CHECK  BTC mid $44,530.50 from cached Hyperliquid snapshot 440s old ...; TTL 10 min.
12:23:46 UTC  SIGNAL       Checked signal from completed daily candle 2026-12-17 (for 2026-12-18): FLAT, target +0.00x. ...
12:23:46 UTC  NO TRADE     No trade: target date 2026-12-18 was already evaluated on an earlier cycle today. ...
12:23:46 UTC  CYCLE DONE   Cycle #2 complete in 0.25s - no trade needed. Equity $10.00, FLAT +0.00x at mark $44,530.50. ...
```

Reading the raw file: `Get-Content runtime\paper_activity.jsonl -Tail 20` (PowerShell).

### GitHub Actions paper automation ($100, real prices, no real orders)

`.github/workflows/paper.yml` runs the paper strategy from GitHub's servers every 15 minutes, so your PC can be off. It is **paper only**: there is no exchange account, wallet, API key or trading secret in the workflow or repository. The only credential used is GitHub's built-in `GITHUB_TOKEN` (scoped to `contents: write`), which publishes the paper state branch.

- **Starting equity: $100 of simulated money.** This is separate from the local dashboard's `runtime/` account (which stays at $10). The first scheduled or manual run creates the GitHub paper account at $100. The $10 minimum-order friction mostly disappears at this size, so more daily volatility adjustments can execute than on the local $10 account.
- **What each run does:** restore `state/*` from the `paper-state` branch -> fetch fresh Hyperliquid public data (BTC mid/bid/ask, completed UTC daily candles, hourly funding) -> run one paper cycle (mark-to-market, hourly funding, daily signal, at most one rebalance per UTC day, modeled 0.065%/side cost) -> append to the activity log -> publish `index.html`, `state/paper_state.json`, `state/paper_activity.jsonl`, `state/engine_state.json`, `state/paper_status.json` to `paper-state`.
- **Concurrency:** a single `quantdesk-paper` concurrency group serialises scheduled and manual runs so two cycles can never trade on stale state at once.
- **Failures:** if a cycle fails (network error, exchange outage), the error is written to the activity log and shown on the static dashboard, the publish step still runs, and then the workflow run is marked failed so it is visible in the Actions tab.
- **Schedule is best-effort:** GitHub cron can start several minutes late and can skip runs during outages. The strategy only evaluates completed daily candles, so a late run simply delays a rebalance.
- **Static dashboard (GitHub Pages):** https://shubhambelbase.github.io/quantdesk-aegis/ - regenerated every run, auto-refreshes every 5 minutes. Raw files are on the `paper-state` branch under `state/`.
- **Manual run:** Actions tab -> *Paper trading (real prices, no real orders)* -> *Run workflow*. Tick `reset` to reset the GitHub paper account to `starting_equity` ($100) before that cycle. Scheduled runs never reset the account.
- **Pause / stop:** disable the workflow in the Actions tab, or edit `state/engine_state.json` on `paper-state` to `{"enabled": false}`. Scheduled runs then skip without changing state or log. Set it back to `true` to resume. To stop a 24-hour experiment, disable the workflow (or run `gh workflow disable "Paper trading (real prices, no real orders)"`); re-enable it later with `gh workflow enable ...`.
- **24 hours is not a validation sample.** The strategy is daily and can sit flat for weeks. A one-day paper result is noise; judge the process over weeks and compare with the disclosed out-of-sample weakness (2025-26).
- **Free-tier notes:** public repositories get free standard GitHub Actions minutes and free GitHub Pages; scheduled workflows on public repos can be disabled after 60 days without repository activity. If the repo is made private, free minutes are limited and Pages may require a paid plan.

---

## Results and limitations

Canonical backtest, $10 start, 2020-01-01 → 2026-11-30, after modeled fees, slippage and funding (from `data/backtest_result.json`):

| Metric | Canonical (continuous sizing) | $10-minimum model | BTC buy & hold |
| --- | --- | --- | --- |
| Final equity from $10 | **$211.56** | $244.29 | $82.79 |
| Multiple | **21.16×** | 24.43× | 8.28× |
| CAGR | 55.5% | 58.8% | — |
| Sharpe | 1.27 | 1.33 | — |
| Max drawdown | **−34.3%** | −34.8% | −76.7% |
| First touch of $100 | 2024-02-14 (day 1,505) | 2023-12-04 | 2024-03-11 |
| Trades / closed episodes | 1,210 / 38 | 119 / — | — |
| Win rate / profit factor | 50% / 6.90 | — | — |
| Fees paid / funding paid | $6.33 / $39.67 | — | — |
| Exposure | 44.9% long, 1.5% short, 53.6% flat | — | — |

**Where the return came from:**

| Subperiod | Multiple | CAGR | Sharpe | Max DD |
| --- | --- | --- | --- | --- |
| Train / design 2020–2022 | 3.43× | 50.9% | 1.22 | −30.8% |
| Validation 2023–2024 | 4.85× | 120.2% | 1.82 | −34.3% |
| **Out-of-sample 2025–2026** | **1.27×** | 13.5% | 0.56 | −25.3% |

Yearly canonical returns: 2020 +196.9%, 2021 +28.3%, 2022 −9.9%, 2023 +143.5%, 2024 +99.0%, **2025 −11.5%**, 2026 +43.8% (BTC buy & hold: +302.2%, +59.6%, −64.2%, +155.9%, +121.1%, −6.4%, −32.0%).

**Bootstrap (5,000 paths, 21-day blocks, if the future repeats the past distribution):** probability of touching $100 from $10 is 0.06% in 1 year, 2.1% in 2 years, 13.2% in 3 years and **52.2% in 5 years** (median 5-year final $89.85, 10th percentile $26.77, 90th percentile $335.60, median max drawdown −38.3%). These are illustrations, not forecasts.

**Robustness:** parameter variants all remain positive (8/24 EMA 18.09×, 12/36 17.41×, SMA50 20.89× with −53.5% DD, SMA200 14.77×, 45% target vol 12.52×, 1.0× max leverage 11.43×, long-only 17.47×). Cost stress: 0.045% all-in 21.57×, base 0.065% 21.16×, 0.120% 20.05×, 0.250% 17.67×. Note the headline is sensitive to leverage and target vol choices.

**Honest caveats**

- Backtests are hypotheses. Past performance does not guarantee future results; 2025 lost money and the out-of-sample window is far weaker than 2023–2024.
- The $10-minimum model ending higher ($244.29) is path luck from skipping early whipsaws, not extra edge. With a $10 account, the $10 order floor adds real friction.
- Shorts are a filter/overlay, not the engine: long-only returned 17.47×; standalone trend shorts have weak evidence and only qualify with crowded-long funding.
- The backtest does not model intra-hour liquidation, funding spikes, exchange downtime, fee-tier changes, or oracle/auto-deleveraging risk. Max notional is 1.5× equity; a 1.5× long can be liquidated by a roughly 66% adverse move before fees and funding.
- Paper results use modeled costs and mid-price marks; real execution involves spread, slippage, partial fills and funding that differ.
- Pattern-lab results are single in-sample event studies with no multiple-testing correction. Candlestick patterns and RSI mean-reversion did not show a reliable edge after fees.
- **Live execution has not been tested against a funded testnet/mainnet account** — no credentials or funds were available in this workspace. The code path is covered by unit tests for planning and gates only.

---

## Live execution (CLI-only, four gates + explicit confirmation)

The dashboard server has **no** live-order route and never reads API keys. Real orders can only be sent from a terminal with `python -m quantdesk.cli live-execute --confirm-live`.

### Prerequisites

1. A Hyperliquid account and a dedicated **API / agent wallet** (Hyperliquid UI → API → generate agent wallet). Use the agent wallet's private key, **never** the master key or seed phrase. An agent wallet can trade but cannot withdraw.
2. `pip install -r requirements.txt` (installs `hyperliquid-python-sdk` and `eth-account`).
3. Start on **testnet**. Note: the Hyperliquid testnet faucet (`https://app.hyperliquid-testnet.xyz/drip`) requires a prior mainnet deposit to drip funds.

### Gates (all required for `execute=True`)

1. `HL_ACCOUNT_ADDRESS` — master account address (the account holding funds)
2. `HL_API_PRIVATE_KEY` — agent wallet private key
3. `LIVE_TRADING_CONFIRMED=YES_I_ACCEPT_RISK`
4. `runtime/KILL` must not exist
5. Plus: `QUANTDESK_LIVE_EXECUTE_TOKEN` non-empty **and** the `--confirm-live` flag (without the flag, the CLI only reads the account and prints a dry-run plan)

`HL_NETWORK` defaults to `testnet` when `--network` is omitted.

### PowerShell runbook

```powershell
# 1) Dry run: reads account state and prints a plan. Sends NO order.
$env:HL_NETWORK = "testnet"
$env:HL_ACCOUNT_ADDRESS = "0x...your main account..."
$env:HL_API_PRIVATE_KEY = "0x...agent wallet key, never the master key..."
$env:LIVE_TRADING_CONFIRMED = "YES_I_ACCEPT_RISK"
python -m quantdesk.cli live-execute

# 2) Review the printed plan. Only then, for this terminal session:
$env:QUANTDESK_LIVE_EXECUTE_TOKEN = "confirm-this-session"
python -m quantdesk.cli live-execute --confirm-live
```

Swap `HL_NETWORK` to `mainnet` only after the testnet path works end to end.

What the live planner does:
- Plans from the latest completed daily signal and current account value; sizes to `target_weight × account_value / mark`, truncating to BTC `szDecimals` (5).
- Blocks opening/increase/flip legs below the $10 minimum; reduce-only closes and scale-downs are allowed; a flip is blocked if the new leg is under $10.
- Sets cross-margin leverage to `ceil(1.5) = 2` before sending, then sends market orders with a 1% slippage cap; the first leg error stops the loop and is surfaced (no silent retries).
- `paper_state.json` is not touched by live execution; live fills are not yet reconciled back into the paper ledger.

### Kill switch

```powershell
New-Item runtime\KILL -ItemType File -Force   # engage: live-execute refuses to send orders
Remove-Item runtime\KILL                      # re-arm (all env gates still required)
```

The paper engine and dashboard keep working while the kill switch is engaged.

### Security notes

- Keys belong only in your terminal session or OS secret store, never in this repository, `.env.example`, the browser, or a chat.
- The local server binds `127.0.0.1`, has no key handling, no analytics, and no live-order endpoint.
- Revoke the agent wallet in the Hyperliquid UI if it may have leaked. Keep only trading capital in the trading account.

---

## Configuration and files

- Strategy/risk parameters: `quantdesk/config.py`.
- Data: `data/raw/` (CSVs), `data/backtest_result.json` (report).
- Runtime state: `runtime/paper_state.json`, `runtime/engine_state.json` (auto-trading on/off, restored on server restart), `runtime/paper_activity.jsonl` (activity log, newest 800 entries), `runtime/hyperliquid_market_cache.json`; optional `runtime/KILL`.
- `AGENT_CONTEXT.md` — cold-start handoff for future agents/humans.
- `.env.example` — env var names and gate values (no secrets).
- `start.bat` — one-click Windows launcher: checks Python/deps, serves on port 8787 (`QUANTDESK_PORT` overrides), opens the browser via `serve --open`.
- `.github/workflows/paper.yml` — GitHub Actions 15-minute paper automation; publishes `paper-state` branch (`state/paper_state.json`, `state/paper_activity.jsonl`, `state/engine_state.json`, `state/paper_status.json`, `index.html`).
- The `snaplytics.io_photo_*.jpg` files are reference images from the earlier research phase and are not used by the app.
