/**
 * Pure prediction-market quantitative methods from:
 * "How to Use Quant Methods to Win on Prediction Markets" (sections 01–19).
 *
 * Implements:
 * - 01 Log odds transform (L / invL)
 * - 02 Shin's margin-removal solver for binary/multi-outcome asks
 * - 03 Log-odds model/market blending
 * - 05 Digital option pricing N(d2) & implied volatility N^-1(p)
 * - 06 Time-decay & gamma guard near the strike/close
 * - 10 Dutch book fee-adjusted arbitrage check
 * - 11 Polymarket parabolic taker fee (r = 0.05 for BTC 5m/15m markets)
 * - 18 Fractional Kelly sizing (quarter-Kelly) & KL divergence growth G*
 * - 19 Correlated-bet exposure cap helper
 */

export const TAKER_FEE_RATE_BTC_SHORT = 0.05; // 5% parabola rate for BTC 5m & 15m markets
export const TAKER_FEE_RATE_OTHER = 0.01;
export const DEFAULT_BLEND_WEIGHT = 0.30; // w = 0.30 (guide section 03)
export const KELLY_MULTIPLIER = 0.25; // quarter-Kelly safe zone (guide section 18)
export const MAX_SINGLE_BET_FRAC = 0.10; // max 10% of bankroll on one round
export const MAX_CORRELATED_OPEN_FRAC = 0.20; // max 20% total open BTC exposure (section 19)
export const MIN_BET_USD = 1.0;

export function clipProb(p, lo = 0.01, hi = 0.99) {
  if (!Number.isFinite(p)) return 0.5;
  return Math.max(lo, Math.min(hi, p));
}

// --- 01: Log odds ---
export function logOdds(p) {
  const c = clipProb(p, 0.01, 0.99);
  return Math.log(c / (1 - c));
}

export function fromLogOdds(l) {
  if (!Number.isFinite(l)) return 0.5;
  const clamped = Math.max(-20, Math.min(20, l));
  return 1 / (1 + Math.exp(-clamped));
}

// Standard normal CDF (Abramowitz & Stegun 26.2.17)
export function normCdf(x) {
  if (!Number.isFinite(x)) return 0.5;
  const sign = x < 0 ? -1 : 1;
  const a = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * a);
  const y =
    1 -
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) *
      t +
      0.254829592) *
      t) *
      Math.exp(-a * a);
  return 0.5 * (1 + sign * y);
}

// Inverse standard normal CDF (Acklam's rational approximation)
export function normInv(p) {
  const x = clipProb(p, 1e-6, 1 - 1e-6);
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const plow = 0.02425;
  const phigh = 1 - plow;
  if (x < plow) {
    const q = Math.sqrt(-2 * Math.log(x));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (x > phigh) {
    const q = Math.sqrt(-2 * Math.log(1 - x));
    return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  const q = x - 0.5;
  const r = q * q;
  return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q /
    (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

// --- 02: Remove Margin With Shin ---
export function shinProbabilities(rawPrices) {
  const pis = rawPrices.map((v) => Math.max(1e-6, Number(v) || 0));
  const beta = pis.reduce((s, v) => s + v, 0);
  if (beta <= 0) return pis.map(() => 1 / Math.max(1, pis.length));
  if (beta <= 1.0001) {
    return { probs: pis.map((v) => v / beta), z: 0, overround: beta };
  }

  function sumForZ(z) {
    const denom = 2 * (1 - z);
    let total = 0;
    for (const pi of pis) {
      total += (Math.sqrt(z * z + (4 * (1 - z) * pi * pi) / beta) - z) / denom;
    }
    return total;
  }

  let lo = 0;
  let hi = 0.99;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (sumForZ(mid) > 1) lo = mid;
    else hi = mid;
  }
  const z = (lo + hi) / 2;
  const denom = 2 * (1 - z);
  const probs = pis.map((pi) => (Math.sqrt(z * z + (4 * (1 - z) * pi * pi) / beta) - z) / denom);
  const norm = probs.reduce((s, v) => s + v, 0) || 1;
  return { probs: probs.map((v) => v / norm), z, overround: beta };
}

// --- 03: Blend Your Model With the Market (in Log Odds) ---
export function blendLogOdds(pModel, pMarket, weight = DEFAULT_BLEND_WEIGHT) {
  const w = Math.max(0, Math.min(1, weight));
  return fromLogOdds(w * logOdds(pModel) + (1 - w) * logOdds(pMarket));
}

// --- 05: Digital Option Pricing & Implied Volatility ---
export function digitalOptionFairPrice(spot, strike, annualVol, yearsToExpiry) {
  if (!(spot > 0) || !(strike > 0)) return 0.5;
  if (!(yearsToExpiry > 0)) return spot >= strike ? 0.99 : 0.01;
  const sigma = Math.max(0.05, Number(annualVol) || 0.5);
  const denom = sigma * Math.sqrt(yearsToExpiry);
  const d2 = Math.log(spot / strike) / denom;
  return clipProb(normCdf(d2), 0.01, 0.99);
}

export function impliedDigitalVol(spot, strike, marketProb, yearsToExpiry) {
  if (!(spot > 0) || !(strike > 0) || !(yearsToExpiry > 0)) return null;
  const logRatio = Math.log(spot / strike);
  if (Math.abs(logRatio) < 1e-6) return null; // unidentifiable right at strike
  const z = normInv(clipProb(marketProb, 0.02, 0.98));
  if (Math.abs(z) < 1e-4) return null;
  const sigma = logRatio / (Math.sqrt(yearsToExpiry) * z);
  if (!Number.isFinite(sigma) || sigma <= 0.02 || sigma > 5.0) return null;
  return sigma;
}

// --- 11: Polymarket Parabolic Taker Fee ---
export function takerFeeRateForTimeframe(timeframe) {
  const tf = String(timeframe || "").toLowerCase();
  return tf === "5m" || tf === "15m" ? TAKER_FEE_RATE_BTC_SHORT : TAKER_FEE_RATE_OTHER;
}

export function takerFeePerShare(price, rate = TAKER_FEE_RATE_BTC_SHORT) {
  const p = clipProb(price, 0.01, 0.99);
  return rate * p * (1 - p);
}

export function takerFeeShareOfStake(price, rate = TAKER_FEE_RATE_BTC_SHORT) {
  const p = clipProb(price, 0.01, 0.99);
  return rate * (1 - p);
}

// --- 10: Dutch Book Arbitrage Check (fee-adjusted) ---
export function checkDutchBook(askUp, askDown, bidUp, bidDown, rate = TAKER_FEE_RATE_BTC_SHORT) {
  const buyEdge =
    askUp != null && askDown != null
      ? 1 - (askUp + askDown + takerFeePerShare(askUp, rate) + takerFeePerShare(askDown, rate))
      : null;
  const sellEdge =
    bidUp != null && bidDown != null
      ? bidUp + bidDown - 1 - (takerFeePerShare(bidUp, rate) + takerFeePerShare(bidDown, rate))
      : null;
  return {
    buyArb: buyEdge != null && buyEdge > 0,
    buyEdge,
    sellArb: sellEdge != null && sellEdge > 0,
    sellEdge,
  };
}

// --- 18: Kelly Criterion & KL Divergence Growth ---
export function kellyAndKl(probWin, effectiveCost) {
  const p = clipProb(probWin, 0.001, 0.999);
  const c = clipProb(effectiveCost, 0.01, 0.99);
  if (p <= c) {
    return { fullKelly: 0, quarterKelly: 0, klGrowth: 0 };
  }
  const fullKelly = (p - c) / (1 - c);
  const quarterKelly = Math.max(0, Math.min(MAX_SINGLE_BET_FRAC, fullKelly * KELLY_MULTIPLIER));
  const klGrowth = p * Math.log(p / c) + (1 - p) * Math.log((1 - p) / (1 - c));
  return { fullKelly, quarterKelly, klGrowth: Math.max(0, klGrowth) };
}

// --- 06 + 11 + 18 + 19: Full Quantitative Trade Evaluation ---
export function evaluateUpDownTrade({
  timeframe,
  minsLeft,
  spot,
  strike,
  realizedVol,
  upAsk,
  upBid,
  upMid,
  downAsk,
  downBid,
  downMid,
  equity,
  cash,
  openExposure,
  momentumBias = 0, // optional small log-odds tilt from trend, bounded
}) {
  const feeRate = takerFeeRateForTimeframe(timeframe);
  const yearsLeft = Math.max(0, minsLeft) / (365.25 * 24 * 60);

  // Market asks & Shin-de-margined fair probabilities (02)
  const rawAskUp = upAsk ?? upMid ?? 0.5;
  const rawAskDown = downAsk ?? downMid ?? 0.5;
  const shin = shinProbabilities([rawAskUp, rawAskDown]);
  const pMktUp = shin.probs[0];
  const pMktDown = shin.probs[1];

  // Dutch book fee-adjusted check (10)
  const dutch = checkDutchBook(upAsk, downAsk, upBid, downBid, feeRate);

  // Digital option fair probability for Up (05)
  const pDigitalUp = digitalOptionFairPrice(spot, strike, realizedVol, yearsLeft);
  // Blend small capped momentum tilt (+-0.12 log-odds max) so we never overpower option math
  const modelTilt = Math.max(-0.12, Math.min(0.12, momentumBias));
  const pModelUp = fromLogOdds(logOdds(pDigitalUp) + modelTilt);
  const pModelDown = 1 - pModelUp;

  // Blend model with Shin-fair market probability in log-odds (03)
  const pBlendUp = blendLogOdds(pModelUp, pMktUp, DEFAULT_BLEND_WEIGHT);
  const pBlendDown = 1 - pBlendUp;

  // Implied volatility diagnostic (05)
  const impliedVol = impliedDigitalVol(spot, strike, pMktUp, yearsLeft);

  // Gamma / near-close danger check (06)
  const distFromStrikePct = strike > 0 ? Math.abs(spot - strike) / strike : 0;
  const gammaDanger = minsLeft <= 2.5 || (minsLeft <= 4.0 && distFromStrikePct < 0.001);

  const spreadUp = upAsk != null && upBid != null ? Math.max(0, upAsk - upBid) : 0.02;
  const spreadDown = downAsk != null && downBid != null ? Math.max(0, downAsk - downBid) : 0.02;

  const evalSide = (outcome, pFinal, ask, spread) => {
    const entryAsk = ask != null ? clipProb(ask, 0.01, 0.99) : null;
    if (entryAsk == null) return { outcome, viable: false, skipReason: "missing ask" };
    const fee = takerFeePerShare(entryAsk, feeRate);
    const hurdle = fee + 0.5 * spread; // Guide section 11 rule
    const rawEdge = pFinal - entryAsk;
    const netEdge = rawEdge - fee;
    const effectiveCost = clipProb(entryAsk + fee, 0.01, 0.99);
    const sizing = kellyAndKl(pFinal, effectiveCost);
    const beatsHurdle = rawEdge > hurdle;
    const inPriceBand = entryAsk >= 0.15 && entryAsk <= 0.85;
    return {
      outcome,
      pFinal,
      entryAsk,
      fee,
      spread,
      hurdle,
      rawEdge,
      netEdge,
      effectiveCost,
      ...sizing,
      beatsHurdle,
      inPriceBand,
      viable: beatsHurdle && inPriceBand && sizing.quarterKelly > 0,
    };
  };

  const upEval = evalSide("Up", pBlendUp, upAsk ?? upMid, spreadUp);
  const downEval = evalSide("Down", pBlendDown, downAsk ?? downMid, spreadDown);

  // Rank candidates by KL divergence growth G* (section 18), not cents of edge.
  const candidates = [upEval, downEval].filter((c) => c.viable);
  candidates.sort((a, b) => b.klGrowth - a.klGrowth);
  const best = candidates[0] || (upEval.netEdge >= downEval.netEdge ? upEval : downEval);

  // Correlated BTC exposure limit (section 19)
  const maxOpenAllowed = Math.max(0, equity * MAX_CORRELATED_OPEN_FRAC - openExposure);
  const rawStake = best.viable ? equity * best.quarterKelly : 0;
  const stakeUsd = Math.min(rawStake, maxOpenAllowed, cash);

  let decision = "SKIP";
  let skipReason = "";

  if (gammaDanger) {
    skipReason = `Near close/strike gamma zone (${minsLeft.toFixed(1)}m left, ${(distFromStrikePct * 100).toFixed(2)}% from strike).`;
  } else if (!candidates.length) {
    if (!best.inPriceBand) {
      skipReason = `Best side (${best.outcome} at ${(best.entryAsk * 100).toFixed(1)}¢) is outside the 15¢-85¢ safe price band.`;
    } else {
      skipReason = `Best edge (${(best.rawEdge * 100).toFixed(1)}¢ on ${best.outcome}) does not beat fee + half-spread hurdle (${(best.hurdle * 100).toFixed(1)}¢).`;
    }
  } else if (maxOpenAllowed < MIN_BET_USD) {
    skipReason = `Correlated BTC exposure cap reached (20% of equity already open).`;
  } else if (stakeUsd < MIN_BET_USD) {
    skipReason = `Quarter-Kelly stake ($${rawStake.toFixed(2)}) or cash ($${cash.toFixed(2)}) is below $${MIN_BET_USD.toFixed(2)} minimum.`;
  } else {
    decision = best.outcome;
  }

  return {
    decision,
    skipReason,
    best,
    stakeUsd: decision === "SKIP" ? 0 : Math.round(stakeUsd * 100) / 100,
    feeRate,
    shin,
    dutch,
    pMktUp,
    pMktDown,
    pDigitalUp,
    pModelUp,
    pBlendUp,
    pBlendDown,
    impliedVol,
    realizedVol,
    distFromStrikePct,
    gammaDanger,
    minsLeft,
    upEval,
    downEval,
  };
}
