-- QuantDesk Aegis — Polymarket BTC Up/Down Paper Trader (D1 Schema)
-- Strictly paper-only ledger. No credentials, no wallets, no real orders.

CREATE TABLE IF NOT EXISTS account (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  starting_equity REAL NOT NULL DEFAULT 100.0,
  cash REAL NOT NULL DEFAULT 100.0,
  stake_usd REAL NOT NULL DEFAULT 5.0,
  paused INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_run_at TEXT,
  last_error TEXT
);

CREATE TABLE IF NOT EXISTS positions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  market_slug TEXT NOT NULL UNIQUE,
  condition_id TEXT,
  question TEXT NOT NULL,
  timeframe TEXT NOT NULL,
  token_id TEXT,
  outcome TEXT NOT NULL,
  entry_price REAL NOT NULL,
  shares REAL NOT NULL,
  stake_usd REAL NOT NULL,
  entry_time TEXT NOT NULL,
  end_time TEXT,
  status TEXT NOT NULL DEFAULT 'OPEN',
  exit_price REAL,
  payout_usd REAL,
  pnl_usd REAL,
  winning_outcome TEXT,
  settled_at TEXT,
  btc_price_entry REAL,
  reason TEXT
);

CREATE TABLE IF NOT EXISTS snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL,
  equity REAL NOT NULL,
  cash REAL NOT NULL,
  open_value REAL NOT NULL,
  btc_price REAL,
  active_slug TEXT,
  up_price REAL,
  down_price REAL
);

CREATE TABLE IF NOT EXISTS activity (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL,
  level TEXT NOT NULL,
  event TEXT NOT NULL,
  message TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_positions_status ON positions(status);
CREATE INDEX IF NOT EXISTS idx_snapshots_ts ON snapshots(ts);
CREATE INDEX IF NOT EXISTS idx_activity_id ON activity(id DESC);
