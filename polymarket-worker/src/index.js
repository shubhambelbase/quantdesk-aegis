/**
 * QuantDesk Aegis — Polymarket BTC Up/Down Paper Trader (Cloudflare Worker)
 *
 * Strictly PAPER ONLY. Uses only public Polymarket Gamma/CLOB APIs and
 * Hyperliquid public candles. No wallets, no private keys, no real orders.
 * Runs automatically on a Cloudflare Cron Trigger every 5 minutes and serves
 * a Simple / Pro status dashboard backed by a dedicated D1 database.
 */

import { renderDashboardHtml } from "./html.js";
import { evaluateUpDownTrade, takerFeePerShare, takerFeeRateForTimeframe } from "./quant.js";

const GAMMA_BASE = "https://gamma-api.polymarket.com";
const CLOB_BASE = "https://clob.polymarket.com";
const HL_INFO_URL = "https://api.hyperliquid.xyz/info";

const STARTING_EQUITY = 100.0;
const STAKE_USD = 5.0;
const MAX_ACTIVITY_ROWS = 400;
const MAX_SNAPSHOT_ROWS = 1000;
const MIN_ENTRY_PRICE = 0.15;
const MAX_ENTRY_PRICE = 0.85;
const MIN_MINUTES_TO_CLOSE = 2;

function isoNow() {
  return new Date().toISOString();
}

function safeJsonParse(raw, fallback = null) {
  if (raw == null) return fallback;
  if (typeof raw !== "string") return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function toNum(v, fallback = null) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

async function fetchJson(url, opts = {}, timeoutMs = 10000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...opts,
      signal: ctrl.signal,
      headers: {
        "user-agent": "quantdesk-aegis-polymarket-paper/1.0",
        accept: "application/json",
        ...(opts.headers || {}),
      },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} from ${new URL(url).hostname}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function ensureSchema(db) {
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS account (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      starting_equity REAL NOT NULL DEFAULT 100.0,
      cash REAL NOT NULL DEFAULT 100.0,
      stake_usd REAL NOT NULL DEFAULT 5.0,
      paused INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      last_run_at TEXT,
      last_error TEXT
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS positions (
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
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts TEXT NOT NULL,
      equity REAL NOT NULL,
      cash REAL NOT NULL,
      open_value REAL NOT NULL,
      btc_price REAL,
      active_slug TEXT,
      up_price REAL,
      down_price REAL
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS activity (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts TEXT NOT NULL,
      level TEXT NOT NULL,
      event TEXT NOT NULL,
      message TEXT NOT NULL
    )`),
  ]);

  // Safe idempotent migrations for quant columns (preserves all existing rows).
  const alters = [
    "ALTER TABLE positions ADD COLUMN fee_usd REAL DEFAULT 0",
    "ALTER TABLE positions ADD COLUMN edge_raw REAL",
    "ALTER TABLE positions ADD COLUMN kl_growth REAL",
    "ALTER TABLE positions ADD COLUMN p_blend REAL",
    "ALTER TABLE positions ADD COLUMN strike_price REAL",
    "ALTER TABLE snapshots ADD COLUMN quant_json TEXT",
  ];
  for (const sql of alters) {
    try {
      await db.prepare(sql).run();
    } catch {
      // Column already exists.
    }
  }
}

async function getOrInitAccount(db) {
  await ensureSchema(db);
  let row = await db.prepare("SELECT * FROM account WHERE id = 1").first();
  if (!row) {
    const now = isoNow();
    await db
      .prepare(
        "INSERT OR IGNORE INTO account (id, starting_equity, cash, stake_usd, paused, created_at, updated_at) VALUES (1, ?, ?, ?, 0, ?, ?)"
      )
      .bind(STARTING_EQUITY, STARTING_EQUITY, STAKE_USD, now, now)
      .run();
    row = await db.prepare("SELECT * FROM account WHERE id = 1").first();
  }
  return row;
}

async function logActivity(db, level, event, message) {
  try {
    await db
      .prepare("INSERT INTO activity (ts, level, event, message) VALUES (?, ?, ?, ?)")
      .bind(isoNow(), level, event, String(message).slice(0, 600))
      .run();
    await db
      .prepare(
        "DELETE FROM activity WHERE id NOT IN (SELECT id FROM activity ORDER BY id DESC LIMIT ?)"
      )
      .bind(MAX_ACTIVITY_ROWS)
      .run();
  } catch {
    // Logging must never crash a cycle.
  }
}

function classifyTimeframe(slug, title) {
  const s = `${slug || ""} ${title || ""}`.toLowerCase();
  if (s.includes("-15m-") || s.includes("15 minute") || s.includes("15m")) return "15m";
  if (s.includes("-5m-") || s.includes("5 minute") || s.includes("5m")) return "5m";
  if (s.includes("-1h-") || s.includes("hourly") || s.includes("1 hour")) return "1h";
  if (s.includes("up or down") || s.includes("updown")) return "daily";
  return "other";
}

function parseBinaryUpDownMarket(event, fallbackSlug = null) {
  const markets = Array.isArray(event?.markets) ? event.markets : [];
  const evTitle = String(event?.title || "");
  const evSlug = String(event?.slug || fallbackSlug || "");

  for (const m of markets) {
    const q = String(m?.question || evTitle);
    const hay = `${evTitle} ${evSlug} ${q}`.toLowerCase();
    const isBtc = hay.includes("bitcoin") || /\bbtc\b/.test(hay);
    const isUpDown = hay.includes("up or down") || hay.includes("updown");
    if (!isBtc || !isUpDown) continue;

    const outcomes = safeJsonParse(m?.outcomes, []);
    const tokenIds = safeJsonParse(m?.clobTokenIds, []);
    const prices = safeJsonParse(m?.outcomePrices, []);
    if (!Array.isArray(outcomes) || outcomes.length !== 2) continue;

    const upIdx = outcomes.findIndex((o) => String(o).toLowerCase() === "up");
    const downIdx = outcomes.findIndex((o) => String(o).toLowerCase() === "down");
    if (upIdx === -1 || downIdx === -1) continue;

    const upToken = Array.isArray(tokenIds) ? String(tokenIds[upIdx] || "") : "";
    const downToken = Array.isArray(tokenIds) ? String(tokenIds[downIdx] || "") : "";
    const endIso = m?.endDate || m?.endDateIso || event?.endDate || null;
    const endMs = endIso ? Date.parse(endIso) : NaN;

    return {
      slug: String(m?.slug || evSlug),
      eventSlug: evSlug,
      conditionId: String(m?.conditionId || ""),
      question: q,
      timeframe: classifyTimeframe(evSlug, evTitle),
      closed: Boolean(m?.closed || event?.closed),
      active: m?.active !== false && event?.active !== false,
      endTime: Number.isFinite(endMs) ? new Date(endMs).toISOString() : null,
      endMs: Number.isFinite(endMs) ? endMs : null,
      upToken,
      downToken,
      upPriceGamma: toNum(prices?.[upIdx]),
      downPriceGamma: toNum(prices?.[downIdx]),
    };
  }
  return null;
}

async function discoverActiveBtcMarket() {
  const nowSec = Math.floor(Date.now() / 1000);
  const nowMs = Date.now();
  const candidates = [];
  const seen = new Set();

  // 1. Direct rolling slug checks for current and next 15-minute windows.
  const bucket15 = Math.floor(nowSec / 900) * 900;
  const slugChecks = [
    `btc-updown-15m-${bucket15}`,
    `btc-updown-15m-${bucket15 + 900}`,
    `btc-updown-5m-${Math.floor(nowSec / 300) * 300}`,
    `btc-updown-5m-${Math.floor(nowSec / 300) * 300 + 300}`,
  ];

  const directResults = await Promise.allSettled(
    slugChecks.map((slug) =>
      fetchJson(`${GAMMA_BASE}/events?slug=${encodeURIComponent(slug)}`, {}, 6000)
    )
  );
  for (let i = 0; i < directResults.length; i++) {
    const res = directResults[i];
    if (res.status !== "fulfilled" || !Array.isArray(res.value)) continue;
    for (const ev of res.value) {
      const parsed = parseBinaryUpDownMarket(ev, slugChecks[i]);
      if (parsed && !parsed.closed && !seen.has(parsed.slug)) {
        seen.add(parsed.slug);
        candidates.push(parsed);
      }
    }
  }

  // 2. General active events discovery for hourly / daily BTC Up or Down markets.
  try {
    const events = await fetchJson(
      `${GAMMA_BASE}/events?active=true&closed=false&limit=100`,
      {},
      8000
    );
    if (Array.isArray(events)) {
      for (const ev of events) {
        const parsed = parseBinaryUpDownMarket(ev);
        if (parsed && !parsed.closed && !seen.has(parsed.slug)) {
          seen.add(parsed.slug);
          candidates.push(parsed);
        }
      }
    }
  } catch {
    // Keep any direct slug candidates we already found.
  }

  const eligible = candidates.filter((c) => {
    if (!c.upToken || !c.downToken) return false;
    if (c.endMs != null) {
      const minsLeft = (c.endMs - nowMs) / 60000;
      if (minsLeft < MIN_MINUTES_TO_CLOSE) return false;
    }
    return true;
  });

  // Prefer 15m > 1h > daily > 5m > other, then soonest closing window.
  const rank = { "15m": 1, "1h": 2, daily: 3, "5m": 4, other: 5 };
  eligible.sort((a, b) => {
    const ra = rank[a.timeframe] || 9;
    const rb = rank[b.timeframe] || 9;
    if (ra !== rb) return ra - rb;
    return (a.endMs || Infinity) - (b.endMs || Infinity);
  });

  return eligible[0] || null;
}

async function fetchTokenQuote(tokenId, fallbackPrice = null) {
  if (!tokenId) return { bid: null, ask: null, mid: fallbackPrice };
  try {
    const book = await fetchJson(
      `${CLOB_BASE}/book?token_id=${encodeURIComponent(tokenId)}`,
      {},
      6000
    );
    const bids = Array.isArray(book?.bids)
      ? book.bids.map((b) => toNum(b?.price)).filter((n) => n != null)
      : [];
    const asks = Array.isArray(book?.asks)
      ? book.asks.map((a) => toNum(a?.price)).filter((n) => n != null)
      : [];
    const bid = bids.length ? Math.max(...bids) : null;
    const ask = asks.length ? Math.min(...asks) : null;
    let mid = bid != null && ask != null ? (bid + ask) / 2 : ask ?? bid;
    if (mid == null) {
      const mp = await fetchJson(
        `${CLOB_BASE}/midpoint?token_id=${encodeURIComponent(tokenId)}`,
        {},
        5000
      );
      mid = toNum(mp?.mid, fallbackPrice);
    }
    return { bid, ask, mid };
  } catch {
    return { bid: null, ask: null, mid: fallbackPrice };
  }
}

function ema(values, period) {
  if (!values.length) return null;
  const k = 2 / (period + 1);
  let out = values[0];
  for (let i = 1; i < values.length; i++) {
    out = values[i] * k + out * (1 - k);
  }
  return out;
}

function timeframeWindowMs(tf) {
  if (tf === "5m") return 5 * 60 * 1000;
  if (tf === "15m") return 15 * 60 * 1000;
  if (tf === "1h") return 60 * 60 * 1000;
  return 24 * 60 * 60 * 1000;
}

async function fetchBtcMarketState(activeMarket = null) {
  const now = Date.now();
  const startTime = now - 24 * 3600 * 1000;
  const candles = await fetchJson(
    HL_INFO_URL,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        type: "candleSnapshot",
        req: { coin: "BTC", interval: "15m", startTime, endTime: now },
      }),
    },
    8000
  );

  if (!Array.isArray(candles) || candles.length < 20) {
    return {
      btcPrice: null,
      strikePrice: null,
      realizedVol: 0.5,
      momentumBias: 0,
      direction: "SKIP",
      spreadPct: 0,
      emaFast: null,
      emaSlow: null,
      reason: "Not enough recent BTC candles to evaluate option fair value.",
    };
  }

  const completed = candles.slice(0, -1);
  const closes = completed.map((c) => toNum(c?.c)).filter((n) => n != null);
  const latestCandle = candles[candles.length - 1];
  const livePrice = toNum(latestCandle?.c, closes[closes.length - 1]);

  // Estimate realized annualized volatility from 15m log returns (365.25 * 96 bars/yr).
  const logRets = [];
  for (let i = 1; i < closes.length; i++) {
    if (closes[i - 1] > 0 && closes[i] > 0) {
      logRets.push(Math.log(closes[i] / closes[i - 1]));
    }
  }
  const meanRet = logRets.reduce((s, v) => s + v, 0) / Math.max(1, logRets.length);
  const varRet =
    logRets.reduce((s, v) => s + (v - meanRet) * (v - meanRet), 0) /
    Math.max(1, logRets.length - 1);
  const barsPerYear = 365.25 * 96;
  const rawVol = Math.sqrt(Math.max(0, varRet) * barsPerYear);
  const realizedVol = Math.max(0.15, Math.min(2.0, rawVol || 0.5));

  // Estimate window open strike K from the candle closest to market start time.
  let strikePrice = toNum(latestCandle?.o, livePrice);
  if (activeMarket?.endMs != null) {
    const winStartMs = activeMarket.endMs - timeframeWindowMs(activeMarket.timeframe);
    let bestCandle = null;
    let bestDiff = Infinity;
    for (const c of candles) {
      const tOpen = toNum(c?.t);
      if (tOpen == null) continue;
      const diff = Math.abs(tOpen - winStartMs);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestCandle = c;
      }
    }
    if (bestCandle && toNum(bestCandle.o) != null) {
      strikePrice = toNum(bestCandle.o);
    }
  }

  const emaFast = ema(closes, 5);
  const emaSlow = ema(closes, 15);
  const spreadPct = emaFast && emaSlow ? ((emaFast - emaSlow) / emaSlow) * 100 : 0;
  // Small bounded log-odds tilt (max +-0.10) from short-term momentum.
  const momentumBias = Math.max(-0.10, Math.min(0.10, spreadPct * 0.25));

  return {
    btcPrice: livePrice,
    strikePrice,
    realizedVol,
    momentumBias,
    direction: spreadPct >= 0.08 ? "Up" : spreadPct <= -0.08 ? "Down" : "SKIP",
    spreadPct,
    emaFast,
    emaSlow,
    reason: `Realized vol ${(realizedVol * 100).toFixed(1)}%/yr, spot $${livePrice?.toLocaleString("en-US") || "-"} vs est. strike $${strikePrice?.toLocaleString("en-US") || "-"}.`,
  };
}

async function settleOpenPositions(db, account) {
  const { results: openRows } = await db
    .prepare("SELECT * FROM positions WHERE status = 'OPEN'")
    .all();
  let cash = Number(account.cash);
  let settledCount = 0;

  for (const pos of openRows || []) {
    try {
      const events = await fetchJson(
        `${GAMMA_BASE}/events?slug=${encodeURIComponent(pos.market_slug)}`,
        {},
        7000
      );
      let market = null;
      if (Array.isArray(events) && events.length) {
        market = events[0]?.markets?.[0] || null;
      }
      if (!market) {
        const ms = await fetchJson(
          `${GAMMA_BASE}/markets?slug=${encodeURIComponent(pos.market_slug)}`,
          {},
          7000
        );
        if (Array.isArray(ms) && ms.length) market = ms[0];
      }
      if (!market) continue;

      const closed = Boolean(market.closed);
      const outcomes = safeJsonParse(market.outcomes, []);
      const prices = safeJsonParse(market.outcomePrices, []);
      if (!closed || !Array.isArray(outcomes) || !Array.isArray(prices)) continue;

      let winningOutcome = null;
      for (let i = 0; i < outcomes.length; i++) {
        const p = toNum(prices[i], 0);
        if (p >= 0.99) {
          winningOutcome = String(outcomes[i]);
          break;
        }
      }
      if (!winningOutcome) continue;

      const won = winningOutcome.toLowerCase() === String(pos.outcome).toLowerCase();
      const exitPrice = won ? 1.0 : 0.0;
      const payout = won ? Number(pos.shares) * 1.0 : 0.0;
      const pnl = payout - Number(pos.stake_usd);
      cash = Math.max(0, cash + payout);
      const now = isoNow();

      await db
        .prepare(
          `UPDATE positions
           SET status = 'SETTLED', exit_price = ?, payout_usd = ?, pnl_usd = ?,
               winning_outcome = ?, settled_at = ?
           WHERE id = ?`
        )
        .bind(exitPrice, payout, pnl, winningOutcome, now, pos.id)
        .run();

      await logActivity(
        db,
        won ? "win" : "loss",
        won ? "settled_win" : "settled_loss",
        `${won ? "WIN" : "LOSS"} on ${pos.market_slug}: bet ${pos.outcome}, resolved ${winningOutcome}. Payout $${payout.toFixed(2)} (P&L ${pnl >= 0 ? "+" : ""}$${pnl.toFixed(2)}).`
      );
      settledCount += 1;
    } catch {
      // Try settling again on the next scheduled cycle.
    }
  }

  if (settledCount > 0) {
    await db
      .prepare("UPDATE account SET cash = ?, updated_at = ? WHERE id = 1")
      .bind(cash, isoNow())
      .run();
    account.cash = cash;
  }
  return settledCount;
}

async function runPaperCycle(env, trigger = "cron") {
  const db = env.DB;
  const account = await getOrInitAccount(db);
  const now = isoNow();

  if (account.paused && trigger === "cron") {
    return { ok: true, paused: true, message: "Account is paused." };
  }

  try {
    await settleOpenPositions(db, account);

    const activeMarket = await discoverActiveBtcMarket();
    const btc = await fetchBtcMarketState(activeMarket);

    let upQuote = { bid: null, ask: null, mid: null };
    let downQuote = { bid: null, ask: null, mid: null };
    let quant = null;

    if (activeMarket) {
      [upQuote, downQuote] = await Promise.all([
        fetchTokenQuote(activeMarket.upToken, activeMarket.upPriceGamma),
        fetchTokenQuote(activeMarket.downToken, activeMarket.downPriceGamma),
      ]);
    }

    const openAggBefore = await db
      .prepare("SELECT COALESCE(SUM(stake_usd), 0) AS open_cost FROM positions WHERE status = 'OPEN'")
      .first();
    const openExposure = Number(openAggBefore?.open_cost || 0);
    const equityBefore = Number(account.cash) + openExposure;

    let action = "no_trade";
    let note = "";

    if (!activeMarket) {
      note = "No active BTC Up/Down market found right now.";
      await logActivity(db, "info", "market_check", note);
    } else {
      const minsLeft =
        activeMarket.endMs != null ? Math.max(0, (activeMarket.endMs - Date.now()) / 60000) : 15;

      quant = evaluateUpDownTrade({
        timeframe: activeMarket.timeframe,
        minsLeft,
        spot: btc.btcPrice || 0,
        strike: btc.strikePrice || btc.btcPrice || 0,
        realizedVol: btc.realizedVol || 0.5,
        upAsk: upQuote.ask,
        upBid: upQuote.bid,
        upMid: upQuote.mid,
        downAsk: downQuote.ask,
        downBid: downQuote.bid,
        downMid: downQuote.mid,
        equity: equityBefore,
        cash: Number(account.cash),
        openExposure,
        momentumBias: btc.momentumBias || 0,
      });

      if (quant.dutch?.buyArb) {
        await logActivity(
          db,
          "warn",
          "dutch_arb",
          `Dutch book gap spotted on ${activeMarket.slug}: fee-adjusted buy edge +${(quant.dutch.buyEdge * 100).toFixed(2)}¢.`
        );
      }

      const existing = await db
        .prepare("SELECT id, outcome, status FROM positions WHERE market_slug = ?")
        .bind(activeMarket.slug)
        .first();

      const upTxt = upQuote.mid != null ? `${(upQuote.mid * 100).toFixed(0)}¢` : "-";
      const downTxt = downQuote.mid != null ? `${(downQuote.mid * 100).toFixed(0)}¢` : "-";

      if (existing) {
        note = `Already tracked ${activeMarket.slug} (${existing.outcome}, ${existing.status}). Odds: Up ${upTxt} / Down ${downTxt} | Shin Up ${(quant.pMktUp * 100).toFixed(1)}%, Blend Up ${(quant.pBlendUp * 100).toFixed(1)}%.`;
        await logActivity(db, "info", "market_check", note);
      } else if (quant.decision === "SKIP") {
        note = `Skipping ${activeMarket.slug} (${activeMarket.timeframe}): ${quant.skipReason} Shin Up ${(quant.pMktUp * 100).toFixed(1)}% vs Digital ${(quant.pDigitalUp * 100).toFixed(1)}% (Blend ${(quant.pBlendUp * 100).toFixed(1)}%).`;
        await logActivity(db, "info", "skip", note);
      } else {
        const chosen = quant.best;
        const chosenToken = chosen.outcome === "Up" ? activeMarket.upToken : activeMarket.downToken;
        const entryAsk = chosen.entryAsk;
        const feePerShare = takerFeePerShare(entryAsk, quant.feeRate);
        const effCost = Math.min(0.99, entryAsk + feePerShare);
        const stake = quant.stakeUsd;
        const shares = stake / effCost;
        const feeUsd = shares * feePerShare;
        const newCash = Number(account.cash) - stake;
        const reason = `Quant edge +${(chosen.rawEdge * 100).toFixed(1)}¢ > hurdle ${(chosen.hurdle * 100).toFixed(1)}¢ (fee ${(feePerShare * 100).toFixed(2)}¢ + half-spread). Blend ${(chosen.pFinal * 100).toFixed(1)}% vs ask ${(entryAsk * 100).toFixed(1)}¢. Quarter-Kelly $${stake.toFixed(2)}, KL ${chosen.klGrowth.toFixed(4)}.`;

        await db.batch([
          db
            .prepare(
              `INSERT INTO positions
               (market_slug, condition_id, question, timeframe, token_id, outcome, entry_price, shares, stake_usd, fee_usd, edge_raw, kl_growth, p_blend, strike_price, entry_time, end_time, status, btc_price_entry, reason)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', ?, ?)`
            )
            .bind(
              activeMarket.slug,
              activeMarket.conditionId,
              activeMarket.question,
              activeMarket.timeframe,
              chosenToken,
              chosen.outcome,
              entryAsk,
              shares,
              stake,
              feeUsd,
              chosen.rawEdge,
              chosen.klGrowth,
              chosen.pFinal,
              btc.strikePrice,
              now,
              activeMarket.endTime,
              btc.btcPrice,
              reason
            ),
          db
            .prepare("UPDATE account SET cash = ?, updated_at = ? WHERE id = 1")
            .bind(newCash, now),
        ]);

        account.cash = newCash;
        action = "opened";
        note = `Paper bet (quant): ${chosen.outcome.toUpperCase()} $${stake.toFixed(2)} on ${activeMarket.slug} at ${(entryAsk * 100).toFixed(1)}¢ (${shares.toFixed(2)} shares, fee $${feeUsd.toFixed(3)}). ${reason}`;
        await logActivity(db, "trade", "open_bet", note);
      }
    }

    // Estimate open position value at stake cost (conservative until settled).
    const openAgg = await db
      .prepare("SELECT COALESCE(SUM(stake_usd), 0) AS open_cost FROM positions WHERE status = 'OPEN'")
      .first();
    const openValue = Number(openAgg?.open_cost || 0);
    const equity = Number(account.cash) + openValue;

    const quantSummary = quant
      ? {
          feeRate: quant.feeRate,
          shinZ: quant.shin?.z ?? null,
          overround: quant.shin?.overround ?? null,
          pMktUp: quant.pMktUp,
          pDigitalUp: quant.pDigitalUp,
          pModelUp: quant.pModelUp,
          pBlendUp: quant.pBlendUp,
          realizedVol: quant.realizedVol,
          impliedVol: quant.impliedVol,
          strikePrice: btc.strikePrice,
          distFromStrikePct: quant.distFromStrikePct,
          gammaDanger: quant.gammaDanger,
          minsLeft: quant.minsLeft,
          bestSide: quant.best?.outcome ?? null,
          bestRawEdge: quant.best?.rawEdge ?? null,
          bestHurdle: quant.best?.hurdle ?? null,
          bestFee: quant.best?.fee ?? null,
          bestKelly: quant.best?.quarterKelly ?? null,
          bestKl: quant.best?.klGrowth ?? null,
          dutchBuyArb: quant.dutch?.buyArb ?? false,
          dutchBuyEdge: quant.dutch?.buyEdge ?? null,
          decision: quant.decision,
          skipReason: quant.skipReason || "",
        }
      : null;

    await db
      .prepare(
        `INSERT INTO snapshots (ts, equity, cash, open_value, btc_price, active_slug, up_price, down_price, quant_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        now,
        equity,
        Number(account.cash),
        openValue,
        btc.btcPrice,
        activeMarket ? activeMarket.slug : null,
        upQuote.mid,
        downQuote.mid,
        quantSummary ? JSON.stringify(quantSummary) : null
      )
      .run();

    await db
      .prepare(
        "DELETE FROM snapshots WHERE id NOT IN (SELECT id FROM snapshots ORDER BY id DESC LIMIT ?)"
      )
      .bind(MAX_SNAPSHOT_ROWS)
      .run();

    await db
      .prepare("UPDATE account SET last_run_at = ?, last_error = NULL, updated_at = ? WHERE id = 1")
      .bind(now, now)
      .run();

    return {
      ok: true,
      action,
      note,
      equity,
      cash: Number(account.cash),
      openValue,
      btc,
      quant: quantSummary,
      activeMarket: activeMarket
        ? { ...activeMarket, upQuote, downQuote }
        : null,
    };
  } catch (err) {
    const msg = `${err?.name || "Error"}: ${err?.message || String(err)}`;
    await db
      .prepare("UPDATE account SET last_run_at = ?, last_error = ?, updated_at = ? WHERE id = 1")
      .bind(now, msg, now)
      .run();
    await logActivity(db, "error", "cycle_error", msg);
    return { ok: false, error: msg };
  }
}

async function loadDashboardState(db) {
  const account = await getOrInitAccount(db);
  const [openRes, settledRes, snapRes, actRes, statsRes] = await Promise.all([
    db.prepare("SELECT * FROM positions WHERE status = 'OPEN' ORDER BY id DESC LIMIT 20").all(),
    db
      .prepare("SELECT * FROM positions WHERE status = 'SETTLED' ORDER BY settled_at DESC LIMIT 40")
      .all(),
    db.prepare("SELECT * FROM snapshots ORDER BY id DESC LIMIT 240").all(),
    db.prepare("SELECT * FROM activity ORDER BY id DESC LIMIT 100").all(),
    db
      .prepare(
        `SELECT
           COUNT(*) AS total_settled,
           SUM(CASE WHEN pnl_usd > 0 THEN 1 ELSE 0 END) AS wins,
           SUM(CASE WHEN pnl_usd <= 0 THEN 1 ELSE 0 END) AS losses,
           COALESCE(SUM(pnl_usd), 0) AS realized_pnl
         FROM positions WHERE status = 'SETTLED'`
      )
      .first(),
  ]);

  const openPositions = openRes.results || [];
  const settledPositions = settledRes.results || [];
  const snapshots = (snapRes.results || []).reverse();
  const activity = actRes.results || [];
  const openCost = openPositions.reduce((s, p) => s + Number(p.stake_usd || 0), 0);
  const equity = Number(account.cash || 0) + openCost;
  const latestSnap = snapshots.length ? snapshots[snapshots.length - 1] : null;

  return {
    ok: true,
    generated_at: isoNow(),
    account: {
      starting_equity: Number(account.starting_equity),
      cash: Number(account.cash),
      open_value: openCost,
      equity,
      pnl: equity - Number(account.starting_equity),
      total_return:
        Number(account.starting_equity) > 0
          ? (equity - Number(account.starting_equity)) / Number(account.starting_equity)
          : 0,
      stake_usd: Number(account.stake_usd),
      paused: Boolean(account.paused),
      created_at: account.created_at,
      updated_at: account.updated_at,
      last_run_at: account.last_run_at,
      last_error: account.last_error,
    },
    stats: {
      open_count: openPositions.length,
      total_settled: Number(statsRes?.total_settled || 0),
      wins: Number(statsRes?.wins || 0),
      losses: Number(statsRes?.losses || 0),
      realized_pnl: Number(statsRes?.realized_pnl || 0),
    },
    latest_market: latestSnap
      ? {
          ts: latestSnap.ts,
          btc_price: latestSnap.btc_price,
          active_slug: latestSnap.active_slug,
          up_price: latestSnap.up_price,
          down_price: latestSnap.down_price,
        }
      : null,
    latest_quant: latestSnap?.quant_json ? safeJsonParse(latestSnap.quant_json, null) : null,
    open_positions: openPositions,
    settled_positions: settledPositions,
    snapshots,
    activity,
  };
}

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runPaperCycle(env, "cron"));
  },

  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;

    if (path === "/api/health") {
      return Response.json({
        ok: true,
        service: "quantdesk-polymarket-btc",
        paper_only: true,
        now: isoNow(),
      });
    }

    if (path === "/api/status") {
      try {
        const state = await loadDashboardState(env.DB);
        return Response.json(state, {
          headers: { "cache-control": "no-store" },
        });
      } catch (err) {
        return Response.json(
          { ok: false, error: err?.message || String(err) },
          { status: 500 }
        );
      }
    }

    if (path === "/api/run" && request.method === "POST") {
      const result = await runPaperCycle(env, "manual");
      return Response.json(result, {
        status: result.ok ? 200 : 502,
        headers: { "cache-control": "no-store" },
      });
    }

    if (path === "/" || path === "/index.html") {
      try {
        const state = await loadDashboardState(env.DB);
        const html = renderDashboardHtml(state);
        return new Response(html, {
          headers: {
            "content-type": "text/html; charset=utf-8",
            "cache-control": "no-store",
          },
        });
      } catch (err) {
        return new Response(
          `<!DOCTYPE html><html><body style="font-family:sans-serif;padding:24px"><h1>QuantDesk Polymarket Paper Trader</h1><p>Error loading dashboard: ${String(err?.message || err)}</p></body></html>`,
          { status: 500, headers: { "content-type": "text/html; charset=utf-8" } }
        );
      }
    }

    return new Response("Not found", { status: 404 });
  },
};
