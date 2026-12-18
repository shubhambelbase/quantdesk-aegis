/* QuantDesk Aegis — dashboard client. Vanilla JS, no build step, no secrets. */
(function () {
  "use strict";

  // ------------------------------------------------------------------ helpers
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  const C = {
    ink: "#18181b",
    rust: "#b4491c",
    green: "#1f6b45",
    ash: "#8b8579",
    amber: "#8a5a08",
    red: "#991b1b",
    grid: "#e7e2d7",
    paper: "#f6f4ee",
  };

  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  function esc(v) {
    return String(v == null ? "" : v).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
  }

  const isNum = (v) => v !== null && v !== undefined && v !== "" && Number.isFinite(Number(v));

  function fmtUsd(v, d = 2) {
    if (!isNum(v)) return "—";
    const n = Number(v);
    const abs = Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
    return (n < 0 ? "−$" : "$") + abs;
  }

  function fmtSignedUsd(v, d = 2) {
    if (!isNum(v)) return "—";
    const n = Number(v);
    const abs = "$" + Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
    return n > 0 ? "+" + abs : n < 0 ? "−" + abs : abs;
  }

  function fmtPrice(v) {
    if (!isNum(v)) return "—";
    const n = Number(v);
    const d = Math.abs(n) >= 1000 ? 2 : Math.abs(n) >= 1 ? 4 : 6;
    return "$" + n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
  }

  function fmtCompactUsd(v) {
    if (!isNum(v)) return "—";
    const n = Number(v);
    if (Math.abs(n) >= 1000) return "$" + (n / 1000).toFixed(n >= 10000 ? 0 : 1) + "k";
    if (Math.abs(n) >= 100) return "$" + n.toFixed(0);
    if (Math.abs(n) >= 10) return "$" + n.toFixed(1);
    return "$" + n.toFixed(2);
  }

  function fmtPct(v, d = 1, signed = false) {
    if (!isNum(v)) return "—";
    const x = Number(v) * 100;
    const sign = x > 0 ? (signed ? "+" : "") : x < 0 ? "−" : "";
    return sign + Math.abs(x).toFixed(d) + "%";
  }

  function fmtMult(v, d = 2) {
    if (!isNum(v)) return "—";
    const n = Number(v);
    return (n >= 100 ? n.toFixed(0) : n >= 10 ? n.toFixed(1) : n.toFixed(2)) + "×";
  }

  function fmtInt(v) {
    if (!isNum(v)) return "—";
    return Number(v).toLocaleString("en-US", { maximumFractionDigits: 0 });
  }

  function fmtWeight(v) {
    if (!isNum(v)) return "0.00×";
    const n = Number(v);
    const sign = n > 0.0005 ? "+" : n < -0.0005 ? "−" : "";
    return sign + Math.abs(n).toFixed(2) + "×";
  }

  function signClass(v) {
    if (!isNum(v)) return "";
    const n = Number(v);
    return n > 1e-9 ? "pos" : n < -1e-9 ? "neg" : "";
  }

  function toDate(v) {
    if (v instanceof Date) return v;
    if (typeof v === "number") return new Date(v);
    if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) return new Date(v + "T00:00:00Z");
    return new Date(v);
  }

  function fmtDate(v) {
    const d = toDate(v);
    if (isNaN(d.getTime())) return "—";
    return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  }

  function fmtDayMonth(v) {
    const d = toDate(v);
    if (isNaN(d.getTime())) return "—";
    return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
  }

  function fmtDateTime(v) {
    const d = toDate(v);
    if (isNaN(d.getTime())) return "—";
    const hh = String(d.getUTCHours()).padStart(2, "0");
    const mm = String(d.getUTCMinutes()).padStart(2, "0");
    return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${hh}:${mm} UTC`;
  }

  function fmtTime(v) {
    const d = toDate(v);
    if (isNaN(d.getTime())) return "—";
    const hh = String(d.getUTCHours()).padStart(2, "0");
    const mm = String(d.getUTCMinutes()).padStart(2, "0");
    return `${hh}:${mm} UTC`;
  }

  const ICON_CHECK = '<svg class="mark" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.6 8.4l3.3 3.3 7.5-7.9" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const ICON_CROSS = '<svg class="mark" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.4 3.4l9.2 9.2M12.6 3.4L3.4 12.6" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>';
  const ICON_DOT = '<svg class="mark" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="2.6" fill="currentColor"/></svg>';
  const ICON_LOCK = '<svg class="lock-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="4.5" y="10.5" width="15" height="10" rx="2" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M8 10.5V8a4 4 0 018 0v2.5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><circle cx="12" cy="15.5" r="1.3" fill="currentColor"/></svg>';
  const ICON_UNLOCK = '<svg class="lock-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="4.5" y="10.5" width="15" height="10" rx="2" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M8 10.5V8a4 4 0 017.4-2" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><circle cx="12" cy="15.5" r="1.3" fill="currentColor"/></svg>';

  const state = {
    dashboard: null,
    report: null,
    tab: "overview",
    visibleSeries: { canonical: true, constrained: true, benchmark: true },
    paperBusy: false,
    loadError: null,
    lastLoadedAt: null,
  };

  async function fetchJSON(url, options) {
    const opts = Object.assign({}, options || {});
    const timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : 45000;
    delete opts.timeoutMs;
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    let timer = null;
    if (ctrl) {
      opts.signal = ctrl.signal;
      timer = setTimeout(() => ctrl.abort(), timeoutMs);
    }
    try {
      const res = await fetch(url, opts);
      let payload = null;
      try {
        payload = await res.json();
      } catch (err) {
        throw new Error(`HTTP ${res.status} (non-JSON response)`);
      }
      if (!res.ok) {
        const msg = payload && payload.error ? payload.error : `HTTP ${res.status}`;
        const error = new Error(msg);
        error.payload = payload;
        error.status = res.status;
        throw error;
      }
      return payload;
    } catch (err) {
      if (err && err.name === "AbortError") {
        throw new Error(`Request timed out after ${Math.round(timeoutMs / 1000)}s. Check your connection and try again.`);
      }
      if (err && err.message === "Failed to fetch") {
        throw new Error("Cannot reach the local QuantDesk server. Is the start.bat / serve window still open?");
      }
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  let toastTimer = null;
  function toast(message) {
    const el = $("#toast");
    el.textContent = message;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.hidden = true;
    }, 4200);
  }

  // ------------------------------------------------------------------- charts
  function logTicks(lo, hi) {
    const out = [];
    for (let e = Math.floor(lo); e <= Math.ceil(hi); e++) {
      for (const m of [1, 2, 5]) {
        const v = m * Math.pow(10, e);
        const l = Math.log10(v);
        if (l >= lo - 1e-9 && l <= hi + 1e-9) out.push({ value: v, pos: l });
      }
    }
    if (out.length > 8) {
      return out.filter((_, i) => i % 2 === 0 || i === out.length - 1);
    }
    return out;
  }

  function niceLinearTicks(min, max, count) {
    count = count || 5;
    const span = max - min;
    if (!(span > 0)) return [{ value: min, pos: min }];
    const rough = span / count;
    const mag = Math.pow(10, Math.floor(Math.log10(rough)));
    const norm = rough / mag;
    const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag;
    const start = Math.ceil((min - step * 1e-7) / step) * step;
    const out = [];
    for (let v = start; v <= max + step * 1e-6; v += step) {
      out.push({ value: Number(v.toFixed(10)), pos: Number(v.toFixed(10)) });
    }
    return out;
  }

  function bisectNearest(points, x) {
    if (!points || !points.length) return null;
    let lo = 0;
    let hi = points.length - 1;
    if (x <= points[0][0]) return points[0];
    if (x >= points[hi][0]) return points[hi];
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (points[mid][0] <= x) lo = mid;
      else hi = mid;
    }
    return Math.abs(points[lo][0] - x) <= Math.abs(points[hi][0] - x) ? points[lo] : points[hi];
  }

  function lookupValue(series, x, xType, tol) {
    if (series.map) {
      const v = series.map.get(x);
      return isNum(v) ? Number(v) : null;
    }
    const p = bisectNearest(series.points, x);
    if (!p) return null;
    if (tol != null && Math.abs(p[0] - x) > tol) return null;
    return isNum(p[1]) ? Number(p[1]) : null;
  }

  function defaultTooltipRows(cfg, x, xType, tol) {
    let html = "";
    for (const s of cfg.series) {
      const v = lookupValue(s, x, xType, tol);
      if (v == null) continue;
      const fmt = s.fmt || ((n) => String(n));
      html += `<span class="tip-row"><span class="tn"><span class="tip-dot" style="background:${s.color}"></span>${esc(s.name)}</span><span class="tv">${fmt(v)}</span></span>`;
    }
    return html;
  }

  function computeXTicks(primaryX, xType, cfg) {
    if (cfg.xTicks && cfg.xTicks.length) return cfg.xTicks;
    if (xType === "time") {
      const firsts = [];
      let last = null;
      for (const x of primaryX) {
        const d = new Date(x);
        const key = d.getUTCFullYear();
        if (key !== last) {
          firsts.push({ x, label: String(key) });
          last = key;
        }
      }
      if (firsts.length >= 2) {
        if (firsts.length > 8) return firsts.filter((_, i) => i % 2 === 0 || i === firsts.length - 1);
        return firsts;
      }
      // Short spans: label months.
      const months = [];
      let lastM = null;
      for (const x of primaryX) {
        const d = new Date(x);
        const key = d.getUTCFullYear() * 12 + d.getUTCMonth();
        if (key !== lastM) {
          months.push({ x, label: MONTHS[d.getUTCMonth()] });
          lastM = key;
        }
      }
      if (months.length > 8) return months.filter((_, i) => i % Math.ceil(months.length / 6) === 0);
      return months;
    }
    // Index-based chart.
    const n = primaryX.length;
    const want = Math.min(cfg.xTickCount || 6, n);
    const out = [];
    for (let k = 0; k < want; k++) {
      const idx = want === 1 ? 0 : Math.round((k * (n - 1)) / (want - 1));
      const x = primaryX[idx];
      out.push({ x, label: cfg.xTickLabel ? cfg.xTickLabel(x) : String(x) });
    }
    return out;
  }

  function renderChart(el, cfg) {
    if (!el) return;
    const allSeries = (cfg.series || []).filter((s) => Array.isArray(s.points) && s.points.length);
    if (!allSeries.length) {
      el.innerHTML = `<div class="chart-empty">${esc(cfg.empty || "No data yet.")}</div>`;
      return;
    }
    const xType = cfg.xType || "time";
    const W = 1000;
    const H = cfg.height || 320;
    const pad = { l: cfg.padLeft == null ? 62 : cfg.padLeft, r: 18, t: 14, b: 30 };
    const plotW = W - pad.l - pad.r;
    const plotH = H - pad.t - pad.b;

    const primary = allSeries[0];
    const primaryX = primary.points.map((p) => p[0]);
    let xMin = Infinity;
    let xMax = -Infinity;
    let yMinRaw = Infinity;
    let yMaxRaw = -Infinity;

    for (const s of allSeries) {
      s.map = new Map();
      s.clean = [];
      const isIndex = xType === "index";
      for (const p of s.points) {
        const x = Number(p[0]);
        const y = Number(p[1]);
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        if (cfg.log && y <= 0) continue;
        s.clean.push([x, y]);
        s.map.set(x, y);
        if (isIndex) {
          xMin = Math.min(xMin, x, 0);
          xMax = Math.max(xMax, x, primaryX.length - 1);
        } else {
          xMin = Math.min(xMin, x);
          xMax = Math.max(xMax, x);
        }
        yMinRaw = Math.min(yMinRaw, y);
        yMaxRaw = Math.max(yMaxRaw, y);
      }
    }
    if (!s_finite(xMin) || !s_finite(xMax) || !s_finite(yMinRaw) || !s_finite(yMaxRaw)) {
      el.innerHTML = `<div class="chart-empty">${esc(cfg.empty || "No data yet.")}</div>`;
      return;
    }
    if (xMax === xMin) xMax = xMin + 1;

    if (cfg.includeZero) {
      yMinRaw = Math.min(yMinRaw, 0);
      yMaxRaw = Math.max(yMaxRaw, 0);
    }
    if (cfg.yDomain) {
      yMinRaw = cfg.yDomain[0];
      yMaxRaw = cfg.yDomain[1];
    }

    const tf = cfg.log ? (v) => Math.log10(v) : (v) => v;
    let yMin = tf(yMinRaw);
    let yMax = tf(yMaxRaw);
    if (cfg.yDomain) {
      yMin = tf(cfg.yDomain[0]);
      yMax = tf(cfg.yDomain[1]);
    } else {
      const ySpan = yMax - yMin || Math.abs(yMax) || 1;
      yMin -= ySpan * (cfg.log ? 0.07 : 0.08);
      yMax += ySpan * (cfg.log ? 0.07 : 0.08);
      if (cfg.log) yMin = Math.max(yMin, 0);
    }
    if (yMax === yMin) yMax = yMin + 1;

    const sx = (x) => pad.l + ((x - xMin) / (xMax - xMin)) * plotW;
    const sy = (v) => pad.t + (1 - (tf(v) - yMin) / (yMax - yMin)) * plotH;

    // Y ticks
    let yTicks;
    if (cfg.yTicks) {
      yTicks = cfg.yTicks.map((v) => ({ value: v, yy: sy(v) }));
    } else if (cfg.log) {
      yTicks = logTicks(yMin, yMax).map((t) => ({ value: t.value, yy: pad.t + (1 - (t.pos - yMin) / (yMax - yMin)) * plotH }));
    } else {
      yTicks = niceLinearTicks(yMin, yMax, cfg.yTickCount || 5).map((t) => ({ value: t.value, yy: sy(t.value) }));
    }
    const yFmt = cfg.yFormat || ((v) => String(v));

    // X ticks
    const xTicks = computeXTicks(primaryX, xType, cfg);

    let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(cfg.ariaLabel || "Line chart")}" preserveAspectRatio="xMidYMid meet">`;
    // Horizontal grid + y labels
    for (const t of yTicks) {
      if (t.yy < pad.t - 2 || t.yy > H - pad.b + 2) continue;
      svg += `<line class="grid-line" x1="${pad.l}" y1="${t.yy.toFixed(1)}" x2="${W - pad.r}" y2="${t.yy.toFixed(1)}"></line>`;
      svg += `<text class="axis-text" x="${pad.l - 8}" y="${(t.yy + 3).toFixed(1)}" text-anchor="end">${esc(yFmt(t.value))}</text>`;
    }
    // Vertical grid + x labels
    xTicks.forEach((t, i) => {
      const xx = sx(t.x);
      if (xx < pad.l - 2 || xx > W - pad.r + 2) return;
      svg += `<line class="grid-line" x1="${xx.toFixed(1)}" y1="${pad.t}" x2="${xx.toFixed(1)}" y2="${H - pad.b}"></line>`;
      const anchor = i === 0 ? "start" : i === xTicks.length - 1 ? "end" : "middle";
      svg += `<text class="axis-text" x="${xx.toFixed(1)}" y="${H - 9}" text-anchor="${anchor}">${esc(t.label)}</text>`;
    });
    svg += `<line class="axis-line" x1="${pad.l}" y1="${H - pad.b}" x2="${W - pad.r}" y2="${H - pad.b}"></line>`;

    // Horizontal reference lines (thresholds)
    if (cfg.hlines) {
      for (const h of cfg.hlines) {
        const yy = sy(h.y);
        if (yy < pad.t || yy > H - pad.b) continue;
        svg += `<line x1="${pad.l}" y1="${yy.toFixed(1)}" x2="${W - pad.r}" y2="${yy.toFixed(1)}" stroke="${h.color || C.red}" stroke-width="1.2" stroke-dasharray="5 4" opacity="0.8"></line>`;
        if (h.label) {
          svg += `<text class="axis-text" x="${W - pad.r - 2}" y="${(yy - 5).toFixed(1)}" text-anchor="end" fill="${h.color || C.red}">${esc(h.label)}</text>`;
        }
      }
    }

    // Area + line paths
    for (const s of allSeries) {
      if (!s.clean.length) continue;
      const d = s.clean.map((p, i) => `${i === 0 ? "M" : "L"}${sx(p[0]).toFixed(1)},${sy(p[1]).toFixed(1)}`).join(" ");
      if (s.area) {
        const baseVal = cfg.areaBase != null ? cfg.areaBase : cfg.includeZero ? 0 : s.clean.reduce((m, p) => Math.min(m, p[1]), Infinity);
        const baseY = pad.t + Math.min(plotH, Math.max(0, (1 - (tf(baseVal) - yMin) / (yMax - yMin)) * plotH));
        const first = s.clean[0];
        const last = s.clean[s.clean.length - 1];
        svg += `<path class="series-area" d="${d} L${sx(last[0]).toFixed(1)},${baseY.toFixed(1)} L${sx(first[0]).toFixed(1)},${baseY.toFixed(1)} Z" fill="${s.color}"></path>`;
      }
      svg += `<path class="series-line" d="${d}" stroke="${s.color}" ${s.dashed ? 'stroke-dasharray="7 5"' : ""} stroke-width="${s.width || 2.1}"></path>`;
      if (s.clean.length === 1) {
        svg += `<circle cx="${sx(s.clean[0][0]).toFixed(1)}" cy="${sy(s.clean[0][1]).toFixed(1)}" r="4" fill="${s.color}" stroke="#fff" stroke-width="1.5"></circle>`;
      }
    }

    // Hover layer
    svg += `<line class="crosshair" x1="0" y1="${pad.t}" x2="0" y2="${H - pad.b}" opacity="0"></line>`;
    svg += `<g class="hover-dots"></g>`;
    svg += `<rect class="hover-surface" x="${pad.l}" y="${pad.t}" width="${plotW}" height="${plotH}" fill="transparent"></rect>`;
    svg += "</svg>";
    el.innerHTML = svg + '<div class="chart-tip" hidden></div>';

    const svgEl = el.querySelector("svg");
    const cross = el.querySelector(".crosshair");
    const dots = el.querySelector(".hover-dots");
    const tip = el.querySelector(".chart-tip");
    const surface = el.querySelector(".hover-surface");
    const xTol = (xMax - xMin) / 140;

    function hide() {
      tip.hidden = true;
      cross.setAttribute("opacity", "0");
      dots.innerHTML = "";
    }

    function move(evt) {
      const rect = svgEl.getBoundingClientRect();
      if (!rect.width) return;
      const vx = ((evt.clientX - rect.left) / rect.width) * W;
      const clamped = Math.min(W - pad.r, Math.max(pad.l, vx));
      let x;
      if (xType === "index") {
        x = Math.round(xMin + ((clamped - pad.l) / plotW) * (xMax - xMin));
        const snapped = sx(x);
        if (snapped < pad.l - 1 || snapped > W - pad.r + 1) return hide();
      } else {
        const rawX = xMin + ((clamped - pad.l) / plotW) * (xMax - xMin);
        // Snap to the nearest primary x value for irregular timestamps.
        let best = primaryX[0];
        for (let i = 0; i < primaryX.length; i++) {
          if (Math.abs(primaryX[i] - rawX) < Math.abs(best - rawX)) best = primaryX[i];
        }
        x = best;
      }
      const px = sx(x);
      cross.setAttribute("x1", px.toFixed(1));
      cross.setAttribute("x2", px.toFixed(1));
      cross.setAttribute("opacity", "1");

      let dotHtml = "";
      for (const s of allSeries) {
        const y = lookupValue(s, x, xType, xTol);
        if (y == null) continue;
        dotHtml += `<circle class="hover-dot" cx="${px.toFixed(1)}" cy="${sy(y).toFixed(1)}" r="3.6" fill="${s.color}"></circle>`;
      }
      dots.innerHTML = dotHtml;

      const dateLabel = cfg.xLabel ? cfg.xLabel(x) : xType === "time" ? fmtDate(x) : String(x);
      const rows = cfg.tooltip ? cfg.tooltip(x, (s) => lookupValue(s, x, xType, xTol)) : defaultTooltipRows(cfg, x, xType, xTol);
      tip.innerHTML = `<span class="tip-date">${esc(dateLabel)}</span>${rows}`;
      tip.hidden = false;
      tip.classList.toggle("flip", vx > W * 0.58);
      tip.style.left = `${(px / W) * 100}%`;
    }

    surface.addEventListener("pointermove", move);
    surface.addEventListener("pointerdown", move);
    surface.addEventListener("pointerleave", hide);
    svgEl.addEventListener("pointerleave", hide);
  }

  function s_finite(n) {
    return typeof n === "number" && Number.isFinite(n);
  }

  function makeLegend(items) {
    return items
      .map((it) => `<span class="legend-item"><span class="legend-swatch${it.dashed ? " is-dashed" : ""}" style="background:${it.color};color:${it.color}"></span>${esc(it.name)}</span>`)
      .join("");
  }

  // ------------------------------------------------------------- render: shell
  function setConn(ok, text) {
    const el = $("#conn-pill");
    el.textContent = text;
    el.className = "pill " + (ok ? "pill-ok" : "pill-bad");
  }

  function renderTicker() {
    const el = $("#ticker");
    const d = state.dashboard;
    const m = d && d.market;
    if (!m) {
      el.innerHTML = '<span class="ticker-loading">Waiting for the first Hyperliquid market snapshot…</span>';
      return;
    }
    const stale = d.engine && d.engine.last_error;
    const items = [
      ["BTC perp mid", fmtUsd(m.mark, 2)],
      ["Completed daily", `${fmtUsd(m.last_completed_daily_close, 2)} · ${esc(m.last_completed_daily_date)}`],
      ["Book", `${fmtUsd(m.bid, 2)} / ${fmtUsd(m.ask, 2)} · ${Number(m.spread_bps).toFixed(2)} bps`],
      ["500d drawdown", `<span class="${signClass(m.trailing_drawdown_from_500d_high)}">${fmtPct(m.trailing_drawdown_from_500d_high, 1)}</span>`],
      ["Funding now", `${fmtPct(m.funding_latest_hourly, 4, true)}/hr · ${fmtPct(m.funding_annualized_latest, 1, true)} ann.`],
      ["Snapshot", fmtDateTime(m.fetched_at)],
    ];
    el.innerHTML = items
      .map(([label, val]) => `<span class="ticker-item"><span class="tk-label">${esc(label)}</span><span class="tk-val">${val}</span></span>`)
      .join("");
    if (stale) el.innerHTML += `<span class="ticker-item"><span class="tk-label">Last engine error</span><span class="tk-val" style="color:var(--no-ink)">${esc(stale)}</span></span>`;
  }

  function setGlobalAlert(message, ok) {
    const el = $("#global-alert");
    if (!message) {
      el.hidden = true;
      el.textContent = "";
      return;
    }
    el.hidden = false;
    el.textContent = message;
    el.className = "alert" + (ok ? " is-ok" : "");
  }

  // ----------------------------------------------------------- render: overview
  function renderOverview() {
    const d = state.dashboard;
    const r = state.report;
    if (!d) return;
    const s = r ? r.summary : null;
    const sig = d.signal;
    const paper = d.paper;
    const mc5 = r ? (r.monte_carlo.horizons || []).find((h) => h.years === 5) : null;

    // Hero copy
    const lede = $("#hero-lede");
    const facts = $("#hero-facts");
    if (r && s) {
      const hit = s.hit_100 && s.hit_100.hit ? `<strong>${esc(fmtDate(s.hit_100.date))}</strong>, ${fmtInt(s.hit_100.days)} days into the sample` : "not yet reached in the sample";
      const oos = r.canonical.subperiods.find((x) => x.label === "Out-of-sample");
      const y2025 = r.canonical.yearly.find((y) => y.year === 2025);
      lede.innerHTML =
        `A daily BTC regime system turned <strong>$10 into ${fmtUsd(s.canonical_final_equity_10)}</strong> in a real-data backtest from January 2020 to November 2026 — <strong>${fmtMult(s.canonical_final_multiple)}</strong> after fees, slippage and funding, against <strong>${fmtMult(s.benchmark_multiple)}</strong> for simply holding BTC. It first touched $100 on ${hit}. ` +
        `The catch: a <strong>${fmtPct(s.canonical_max_dd, 1)}</strong> max drawdown, a losing 2025 (${fmtPct(y2025 ? y2025.return : 0, 1)}), and only <strong>${fmtMult(oos ? oos.final_multiple : 0)}</strong> across the 2025–2026 out-of-sample window.`;
      facts.innerHTML =
        `<div class="hero-fact"><span class="hf-label">Canonical backtest</span><span class="hf-value">${fmtMult(s.canonical_final_multiple)}</span><span class="hf-sub">$10 → ${fmtUsd(s.canonical_final_equity_10)} · Sharpe ${Number(s.canonical_sharpe).toFixed(2)}</span></div>` +
        `<div class="hero-fact"><span class="hf-label">$10 minimum-order model</span><span class="hf-value">${fmtMult(s.constrained_final_multiple)}</span><span class="hf-sub">$10 → ${fmtUsd(s.constrained_final_equity_10)} · Hyperliquid’s $10 order floor enforced</span></div>` +
        `<div class="hero-fact"><span class="hf-label">5-year hit odds*</span><span class="hf-value">${mc5 ? Math.round(mc5.p_hit_target * 100) + "%" : "—"}</span><span class="hf-sub">Bootstrap P(reach $100) · *if the future repeats</span></div>`;
    } else {
      lede.textContent = "No backtest report found. Run `python -m quantdesk.cli backtest` to generate the evidence file, then reload.";
      facts.innerHTML = "";
    }

    // Stance card
    const stanceEl = $("#stance-card");
    if (!sig) {
      stanceEl.className = "stance-card";
      stanceEl.innerHTML = '<div class="stance-loading">Waiting for the first paper-engine cycle to compute a live signal…</div>';
    } else {
      const stanceClass = sig.stance === "LONG" ? "stance-long" : sig.stance === "SHORT" ? "stance-short" : "stance-flat";
      stanceEl.className = "stance-card " + stanceClass;
      const checks = (sig.checks || [])
        .map((c) => {
          const pass = c.pass === true;
          return `<div class="stance-check ${pass ? "is-pass" : "is-fail"}">${pass ? ICON_CHECK : ICON_CROSS}<span>${esc(c.detail || c.check)}</span></div>`;
        })
        .join("");
      stanceEl.innerHTML =
        `<div class="stance-head"><span class="stance-kicker">Actionable signal · as of ${esc(sig.as_of)} close</span><span class="stance-badge is-live"><span class="dot" style="width:6px;height:6px;border-radius:50%;background:#86c79f;display:inline-block"></span>Live paper</span></div>` +
        `<div class="stance-stance">${esc(sig.title)}</div>` +
        `<div class="stance-tagline">${esc(sig.stance)} regime · target for ${esc(sig.for_date || "next UTC day")} · ${esc(sig.stance_detail || "")}</div>` +
        `<div class="stance-weight-row"><div><div class="stance-weight-label">Target weight</div><div class="stance-weight">${fmtWeight(sig.target_weight)}<small>of paper equity</small></div></div><div class="stance-price"><span class="sp-val">${fmtPrice(d.market ? d.market.mark : sig.price)}</span><span class="sp-sub">Hyperliquid mid${d.market ? " · " + fmtTime(d.market.fetched_at) : ""}</span></div></div>` +
        `<p class="stance-rationale">${esc(sig.rationale)}</p>` +
        `<div class="stance-checks">${checks}</div>` +
        `<div class="stance-foot"><span>Next check: ${esc(sig.execution || "next UTC open")}</span><span>Vol scale ${isNum(sig.scale) ? Number(sig.scale).toFixed(2) + "×" : "—"}</span></div>`;
    }

    // Stat strip
    const stat = (label, value, sub, tone) => `<div class="stat"><div class="stat-label">${esc(label)}</div><div class="stat-value ${tone || ""}">${value}</div><div class="stat-sub">${sub || ""}</div></div>`;
    if (r && s) {
      const oos2 = r.canonical.subperiods.find((x) => x.label === "Out-of-sample");
      $("#overview-stats").innerHTML =
        stat("Backtest multiple", fmtMult(s.canonical_final_multiple), `$10 → ${fmtUsd(s.canonical_final_equity_10)}` ) +
        stat("CAGR", fmtPct(s.canonical_cagr, 1), "2020-01 → 2026-11, after costs") +
        stat("Sharpe", Number(s.canonical_sharpe).toFixed(2), "Daily returns, 365-day annualisation") +
        stat("Max drawdown", fmtPct(s.canonical_max_dd, 1), `Buy & hold: ${fmtPct(s.benchmark_max_dd, 1)}`, "neg") +
        stat("Out-of-sample 2025–26", fmtMult(oos2 ? oos2.final_multiple : 0), `CAGR ${fmtPct(oos2 ? oos2.cagr : 0, 1)} · not a repeat of 2023–24`) +
        stat("Paper account", fmtUsd(paper ? paper.equity : 10), `${paper ? paper.position_side : "FLAT"} ${paper ? fmtWeight(paper.position_weight) : "0.00×"} · forward test`);
    } else {
      $("#overview-stats").innerHTML = "";
    }

    // Equity chart
    if (r) {
      const canon = r.canonical.curve;
      const cons = r.constrained.curve;
      const bench = r.benchmark.curve;
      $("#overview-legend").innerHTML = makeLegend([
        { name: "Canonical strategy", color: C.rust },
        { name: "$10-min model", color: C.green },
        { name: "BTC buy & hold", color: C.ash, dashed: true },
      ]);
      renderChart($("#overview-equity"), {
        height: 330,
        log: true,
        series: [
          { name: "Canonical strategy", color: C.rust, points: canon, fmt: (v) => fmtUsd(v, 2) },
          { name: "$10-min model", color: C.green, points: cons, fmt: (v) => fmtUsd(v, 2) },
          { name: "BTC buy & hold", color: C.ash, points: bench, dashed: true, fmt: (v) => fmtUsd(v, 2) },
        ],
        yFormat: fmtCompactUsd,
        ariaLabel: "Growth of $10 from 2020 to 2026 for the strategy, the $10-minimum model, and BTC buy and hold, log scale",
      });
    }

    // Truth list
    if (r && s) {
      const oos = r.canonical.subperiods.find((x) => x.label === "Out-of-sample");
      const y2025 = r.canonical.yearly.find((y) => y.year === 2025);
      const longOnly = r.sensitivity.find((x) => x.dimension === "Short size" && x.label === "0% (long only)");
      const items = [
        `<span class="tl-tag">01</span><strong>Most of the edge was earned in 2023–2024.</strong> The 2025–2026 out-of-sample window returned ${fmtMult(oos.final_multiple)} after costs and 2025 itself returned ${fmtPct(y2025 ? y2025.return : 0, 1)}. A 10× target was a multi-year outcome (${fmtInt(s.hit_100.days)} days in-sample), not a quick trade.`,
        `<span class="tl-tag">02</span><strong>Drawdowns are the price of admission.</strong> ${fmtPct(s.canonical_max_dd, 1)} peak-to-trough historically vs ${fmtPct(s.benchmark_max_dd, 1)} for BTC buy & hold. With up to 1.5× notional, a violent adverse move can trigger liquidation on a real account.`,
        `<span class="tl-tag">03</span><strong>Shorts are a filter, not the engine.</strong> Long-only returned ${longOnly ? fmtMult(longOnly.final_multiple) : "—"}; adding the half-size, funding-gated short overlay lifted the full sample to ${fmtMult(s.canonical_final_multiple)}. Standalone trend shorts have weak evidence.`,
        `<span class="tl-tag">04</span><strong>The $10 minimum bites.</strong> Hyperliquid rejects orders below $10. On a $10 account, lot rounding can push a 1.0× target under $10 notional and the order is skipped; more equity reduces this distortion. The “$10-min model” ending at ${fmtUsd(s.constrained_final_equity_10)} is path luck from skipped whipsaws, not extra edge.`,
        `<span class="tl-tag">05</span><strong>Paper results are a discipline check, not proof.</strong> The paper account trades on real Hyperliquid public data with no real money; its history is short and cannot validate future returns.`,
      ];
      $("#truth-list").innerHTML = items.map((x) => `<li>${x}</li>`).join("");
    }

    // Pillars
    const pillars = $("#overview-pillars");
    const livePass = d.live ? d.live.checks.filter((c) => c.pass).length : 0;
    const engO = d.engine || {};
    const engineState = !engO.loop_running
      ? "Auto paper trading off (server started with --no-engine)"
      : engO.last_error
        ? "Last cycle failed ? see Paper Desk"
        : engO.enabled
          ? `Auto paper trading running ? every ${Math.round((engO.interval_s || 900) / 60)} min`
          : "Auto paper trading paused";
    pillars.innerHTML =
      `<article class="card pillar"><span class="pillar-num">01 / THE SYSTEM</span><h3>Trend first. Funding second. Flat otherwise.</h3><p>EMA${r ? r.strategy.params.ema_fast : 10}/${r ? r.strategy.params.ema_slow : 30} momentum with a ${r ? r.strategy.params.sma_trend : 100}-day trend filter for longs. A half-size short needs both a downtrend and 7-day funding in the top ${r ? Math.round((1 - r.strategy.params.short_funding_pct) * 100) : 20}% of its year. Volatility targeting caps leverage at ${r ? r.strategy.params.max_leverage : 1.5}×.</p><div class="pillar-stat">${r ? `${fmtInt(r.canonical.metrics.trades)} rebalances · ${r.canonical.metrics.closed_episodes} closed episodes · win rate ${fmtPct(r.canonical.metrics.win_rate, 0)}` : "Loading backtest…"}</div><div class="pillar-foot"><button type="button" class="link-btn" data-goto="strategy">See rules &amp; live signal →</button></div></article>` +
      `<article class="card pillar"><span class="pillar-num">02 / THE PAPER ACCOUNT</span><h3>${fmtUsd(paper ? paper.equity : 10)} <span style="font-family:var(--font-mono);font-size:0.72rem;font-weight:400;color:var(--ink-muted)">${paper ? fmtPct(paper.total_return, 2, true) : "0.00%"}</span></h3><p>${paper && paper.position_side !== "FLAT" ? `Currently ${esc(paper.position_side)} ${fmtWeight(paper.position_weight)} of equity at ${fmtPrice(paper.mark)}.` : "Currently flat — no position, no funding, no exposure."} The engine polls Hyperliquid public data, applies hourly funding and rebalances once per UTC day.</p><div class="pillar-stat">${engineState}${paper ? " · last cycle " + esc(fmtDateTime(paper.last_cycle ? paper.last_cycle.at : paper.updated_at)) : ""}</div><div class="pillar-foot"><button type="button" class="link-btn" data-goto="paper">Open the paper desk →</button></div></article>` +
      `<article class="card pillar"><span class="pillar-num">03 / REAL MONEY</span><h3>Trading is locked by design.</h3><p>Live execution is not wired to this dashboard. It requires a separate local CLI command, an agent-wallet key set only in your terminal, a risk acknowledgement, a kill-switch check and a second session token.</p><div class="pillar-stat">${livePass}/${d.live ? d.live.checks.length : 4} live gates satisfied · no live-order endpoint in this server</div><div class="pillar-foot"><button type="button" class="link-btn" data-goto="live">Read the live &amp; risk checklist →</button></div></article>`;
  }

  // -------------------------------------------------------- render: performance
  function renderPerformance() {
    const r = state.report;
    if (!r) {
      $("#perf-kpis").innerHTML = '<p class="empty-cell">Backtest report not found. Run <code>python -m quantdesk.cli backtest</code> and reload.</p>';
      return;
    }
    const m = r.canonical.metrics;
    const kpi = (label, value, sub, tone) => `<div class="kpi"><div class="kpi-label">${esc(label)}</div><div class="kpi-value ${tone || ""}">${value}</div><div class="kpi-sub">${sub || ""}</div></div>`;
    $("#perf-kpis").innerHTML =
      kpi("Final $10", fmtUsd(m.final_equity), `${fmtMult(m.final_multiple)} multiple`, "pos") +
      kpi("CAGR", fmtPct(m.cagr, 1), `${fmtInt(m.days)} calendar days`) +
      kpi("Volatility", fmtPct(m.vol, 1), "Annualised, daily closes") +
      kpi("Sharpe", Number(m.sharpe).toFixed(2), `Sortino ${Number(m.sortino).toFixed(2)}`) +
      kpi("Max drawdown", fmtPct(m.max_dd, 1), `Calmar ${Number(m.calmar).toFixed(2)}`, "neg") +
      kpi("Rebalances", fmtInt(m.trades), `${fmtInt(m.closed_episodes)} closed episodes`) +
      kpi("Win rate", fmtPct(m.win_rate, 0), `Profit factor ${Number(m.profit_factor).toFixed(2)}`) +
      kpi("Fees", fmtUsd(m.fees_paid), "Modeled all-in, cumulative") +
      kpi("Funding paid", fmtUsd(m.funding_paid), "Net cost on perp notional") +
      kpi("Exposure", fmtPct(m.long_share, 0) + " long", `${fmtPct(m.short_share, 1)} short · ${fmtPct(m.flat_share, 0)} flat`);

    // Equity chart with toggles
    const show = state.visibleSeries;
    const series = [];
    if (show.canonical) series.push({ name: "Canonical", color: C.rust, points: r.canonical.curve, fmt: (v) => fmtUsd(v, 2), width: 2.3 });
    if (show.constrained) series.push({ name: "$10-min model", color: C.green, points: r.constrained.curve, fmt: (v) => fmtUsd(v, 2) });
    if (show.benchmark) series.push({ name: "BTC buy & hold", color: C.ash, points: r.benchmark.curve, dashed: true, fmt: (v) => fmtUsd(v, 2) });
    renderChart($("#perf-equity"), {
      height: 390,
      log: true,
      series,
      yFormat: fmtCompactUsd,
      ariaLabel: "Log-scale growth of $10 for selected backtest series",
      empty: "Select at least one series.",
    });
    const mC = r.constrained.metrics;
    const mB = r.benchmark.metrics;
    $("#perf-equity-note").innerHTML =
      `Canonical ends at <strong>${fmtUsd(m.final_equity)}</strong> (${fmtMult(m.final_multiple)}), the $10-min model at <strong>${fmtUsd(mC.final_equity)}</strong> (${fmtMult(mC.final_multiple)}), and BTC buy & hold at ${fmtUsd(mB.final_equity)} (${fmtMult(mB.final_multiple)}). ` +
      `The $10-min model enforces a $10 floor on opening/resizing orders with a continuous unit ledger; it skips small early trades, which happened to avoid some whipsaws. Treat the difference as noise, not as a repeatable improvement.`;
    $$(".seg-btn[data-series]").forEach((btn) => {
      const on = !!state.visibleSeries[btn.dataset.series];
      btn.classList.toggle("is-active", on);
      btn.setAttribute("aria-pressed", on ? "true" : "false");
    });

    renderChart($("#perf-drawdown"), {
      height: 240,
      includeZero: true,
      area: true,
      series: [{ name: "Drawdown", color: C.rust, points: r.canonical.drawdown_curve, area: true, fmt: (v) => fmtPct(v, 1) }],
      yFormat: (v) => fmtPct(v, 0),
      tooltip: (x, get) => {
        const v = get(series[0]);
        return `<span class="tip-row"><span class="tn"><span class="tip-dot" style="background:${C.rust}"></span>Drawdown from peak</span><span class="tv">${fmtPct(v, 2)}</span></span>`;
      },
      ariaLabel: "Canonical strategy drawdown from peak, 2020 to 2026",
    });

    renderYearly();
    renderSubperiods(r);
    renderMonteCarlo(r);
    renderCosts(r);
    renderSensitivity(r);
    const d = r.data || {};
    $("#perf-provenance").innerHTML =
      `Data: ${esc(d.source || "Binance Vision")} · ${esc(d.symbol || "BTCUSDT perpetual")} · ${fmtInt(d.bars)} hourly bars and ${fmtInt(d.funding_points)} funding points · ${esc(fmtDate(d.start))} → ${esc(fmtDate(d.end))}. ` +
      `Fee model: ${fmtPct(d.fee_rate, 3)} all-in per side (0.045% taker + 0.02% modeled slippage). Report generated ${esc(fmtDateTime(r.generated_at))}. Backtest does not model intra-hour liquidation, funding-rate spikes, exchange downtime, or changes in fee tiers.`;
  }

  function renderYearly() {
    const r = state.report;
    const el = $("#perf-yearly");
    if (!r) return;
    const canon = r.canonical.yearly;
    const bench = r.benchmark.yearly;
    const bMap = Object.fromEntries(bench.map((y) => [y.year, y.return]));
    const years = Array.from(new Set([...canon.map((y) => y.year), ...bench.map((y) => y.year)])).sort();
    const cMap = Object.fromEntries(canon.map((y) => [y.year, y.return]));
    const maxAbs = Math.max(0.1, ...years.map((y) => Math.max(Math.abs(cMap[y] || 0), Math.abs(bMap[y] || 0))));
    const bar = (v, cls) => {
      const width = (Math.abs(v) / maxAbs) * 50;
      const left = v >= 0 ? 50 : 50 - width;
      return `<div class="year-track"><span class="year-zero" style="left:50%"></span><span class="year-fill ${cls} ${v >= 0 ? "pos" : "neg"}" style="left:${left}%;width:${width}%"></span></div>`;
    };
    el.innerHTML =
      `<div class="yearly">` +
      years
        .map((y) => {
          const cv = isNum(cMap[y]) ? cMap[y] : null;
          const bv = isNum(bMap[y]) ? bMap[y] : null;
          return (
            `<div class="year-row"><span class="yr-label">${y}</span><div class="year-bars">` +
            (cv != null ? bar(cv, "") : '<div class="year-track"></div>') +
            (bv != null ? bar(bv, "bench") : '<div class="year-track"></div>') +
            `</div><div class="yr-val"><span class="${cv != null ? signClass(cv) : "muted"}">${cv != null ? fmtPct(cv, 1, true) : "—"}</span><span class="muted" style="display:block;font-weight:400">${bv != null ? fmtPct(bv, 1, true) : "—"}</span></div></div>`
          );
        })
        .join("") +
      `</div><div class="legend-row"><span class="legend-item"><span class="legend-swatch" style="background:${C.ink}"></span>Canonical</span><span class="legend-item"><span class="legend-swatch" style="background:${C.ash}"></span>BTC buy &amp; hold</span></div>`;
  }

  function renderSubperiods(r) {
    const rows = r.canonical.subperiods;
    const consFull = r.constrained.subperiods.find((x) => x.label === "Full history");
    const html =
      `<table class="data"><thead><tr><th>Window</th><th>Period</th><th class="num">Multiple</th><th class="num">CAGR</th><th class="num">Sharpe</th><th class="num">Max DD</th></tr></thead><tbody>` +
      rows
        .map((x) => {
          const hl = x.label === "Out-of-sample" || x.label === "Full history" ? ' class="is-highlight"' : "";
          return `<tr${hl}><td><strong>${esc(x.label)}</strong>${x.label === "Out-of-sample" ? '<span class="cell-sub">closest thing to a true forward test</span>' : ""}</td><td class="mono">${esc(x.period)}</td><td class="num">${fmtMult(x.final_multiple)}</td><td class="num">${fmtPct(x.cagr, 1)}</td><td class="num">${Number(x.sharpe).toFixed(2)}</td><td class="num neg">${fmtPct(x.max_dd, 1)}</td></tr>`;
        })
        .join("") +
      (consFull ? `<tr class="is-group-start"><td><strong>$10-min model</strong><span class="cell-sub">same dates, $10 order floor</span></td><td class="mono">${esc(consFull.period)}</td><td class="num">${fmtMult(consFull.final_multiple)}</td><td class="num">${fmtPct(consFull.cagr, 1)}</td><td class="num">${Number(consFull.sharpe).toFixed(2)}</td><td class="num neg">${fmtPct(consFull.max_dd, 1)}</td></tr>` : "") +
      `</tbody></table>`;
    $("#perf-subperiods").innerHTML = html;
  }

  function renderMonteCarlo(r) {
    const mc = r.monte_carlo;
    const rows = mc.horizons || [];
    $("#perf-mc").innerHTML =
      `<table class="data"><thead><tr><th>Horizon</th><th class="num">P(hit $100)</th><th class="num">Median final</th><th class="num">10th pct</th><th class="num">90th pct</th><th class="num">Median max DD</th></tr></thead><tbody>` +
      rows
        .map((h) => {
          const hl = h.years === 5 ? ' class="is-highlight"' : "";
          return `<tr${hl}><td><strong>${h.years} year${h.years === 1 ? "" : "s"}</strong>${h.p_hit_within_days_median ? `<span class="cell-sub">median hit on day ${fmtInt(h.p_hit_within_days_median)}</span>` : ""}</td><td class="num">${Math.round(h.p_hit_target * 100)}%</td><td class="num">${fmtUsd(h.median_final)}</td><td class="num">${fmtUsd(h.p10_final)}</td><td class="num">${fmtUsd(h.p90_final)}</td><td class="num">${fmtPct(h.median_max_dd, 1)}</td></tr>`;
        })
        .join("") +
      `</tbody></table>`;
    $("#perf-mc-note").textContent = `${mc.note || ""} ${fmtInt(mc.paths)} paths · ${mc.block_days}-day blocks · seed ${mc.seed}. Illustrative only.`;
  }

  function renderCosts(r) {
    $("#perf-costs").innerHTML =
      `<table class="data"><thead><tr><th>Cost scenario</th><th class="num">All-in / side</th><th class="num">Multiple</th><th class="num">CAGR</th><th class="num">Max DD</th></tr></thead><tbody>` +
      r.cost_stress
        .map((x, i) => `<tr${i === 1 ? ' class="is-highlight"' : ""}><td>${esc(x.label)}${i === 1 ? '<span class="cell-sub">base case used everywhere in this dashboard</span>' : ""}</td><td class="num">${fmtPct(x.fee_rate, 3)}</td><td class="num">${fmtMult(x.final_multiple)}</td><td class="num">${fmtPct(x.cagr, 1)}</td><td class="num">${fmtPct(x.max_dd, 1)}</td></tr>`)
        .join("") +
      `</tbody></table>`;
  }

  function renderSensitivity(r) {
    let prevDim = null;
    $("#perf-sensitivity").innerHTML =
      `<table class="data"><thead><tr><th>Parameter</th><th>Variant</th><th class="num">Multiple</th><th class="num">Sharpe</th><th class="num">Max DD</th><th class="num">Trades</th></tr></thead><tbody>` +
      r.sensitivity
        .map((x) => {
          const group = x.dimension !== prevDim;
          prevDim = x.dimension;
          const cls = [x.is_canonical ? "is-highlight" : "", group && !x.is_canonical ? "" : ""].join(" ").trim();
          return `<tr class="${cls}"><td>${group ? `<strong>${esc(x.dimension)}</strong>` : ""}</td><td>${esc(x.label)}${x.is_canonical ? ' <span class="badge badge-used">Chosen</span>' : ""}</td><td class="num">${fmtMult(x.final_multiple)}</td><td class="num">${Number(x.sharpe).toFixed(2)}</td><td class="num">${fmtPct(x.max_dd, 1)}</td><td class="num">${fmtInt(x.trades)}</td></tr>`;
        })
        .join("") +
      `</tbody></table>`;
  }

  // ----------------------------------------------------------- render: strategy
  function renderStrategy() {
    const d = state.dashboard;
    const r = state.report;
    const sig = d && d.signal;

    // Signal detail
    const sd = $("#sig-detail");
    if (!sig) {
      sd.innerHTML = '<p class="empty-cell">No live signal yet. Run a paper cycle or wait for the engine’s first refresh.</p>';
    } else {
      const checks = (sig.checks || [])
        .map((c) => {
          const cls = c.pass === true ? "is-pass" : c.pass === false ? "is-fail" : "is-info";
          const icon = c.pass === true ? ICON_CHECK : c.pass === false ? ICON_CROSS : ICON_DOT;
          return `<li class="check-row ${cls}">${icon}<span><strong>${esc(c.check)}</strong> — ${esc(c.detail)}</span></li>`;
        })
        .join("");
      const p = (r && r.strategy.params) || (d && d.params) || {};
      const weightTone = sig.target_weight > 0 ? "pos" : sig.target_weight < 0 ? "neg" : "";
      sd.innerHTML =
        `<div class="sd-head"><div><p class="kicker">Actionable signal · computed from close ${esc(sig.as_of)}</p><div class="sd-stance ${weightTone}">${esc(sig.stance)} · ${fmtWeight(sig.target_weight)}</div><div class="stance-tagline">${esc(sig.title)} — for ${esc(sig.for_date || "next UTC day")}</div></div><span class="badge ${sig.stance === "LONG" ? "badge-good" : sig.stance === "SHORT" ? "badge-bad" : ""}">${esc(sig.stance)}</span></div>` +
        `<p class="sd-rationale">${esc(sig.rationale)}</p>` +
        `<ul class="check-list">${checks}</ul>` +
        `<div class="sd-stats">` +
        `<div class="sd-stat"><span class="sdl">Daily close</span><span class="sdv">${fmtPrice(sig.price)}</span></div>` +
        `<div class="sd-stat"><span class="sdl">EMA${p.ema_fast || 10} / EMA${p.ema_slow || 30}</span><span class="sdv">${fmtPrice(sig.ema_fast)} / ${fmtPrice(sig.ema_slow)}</span></div>` +
        `<div class="sd-stat"><span class="sdl">SMA${p.sma_trend || 100} trend filter</span><span class="sdv">${fmtPrice(sig.sma_trend)}</span></div>` +
        `<div class="sd-stat"><span class="sdl">RSI 14</span><span class="sdv">${isNum(sig.rsi14) ? Number(sig.rsi14).toFixed(1) : "—"}</span></div>` +
        `<div class="sd-stat"><span class="sdl">Realised vol (ann.)</span><span class="sdv">${fmtPct(sig.rv, 1)}</span></div>` +
        `<div class="sd-stat"><span class="sdl">Vol scale</span><span class="sdv">${isNum(sig.scale) ? Number(sig.scale).toFixed(2) + "×" : "—"}</span></div>` +
        `<div class="sd-stat"><span class="sdl">7-day funding sum</span><span class="sdv">${fmtPct(sig.funding_7d, 3, true)}</span></div>` +
        `<div class="sd-stat"><span class="sdl">Funding percentile</span><span class="sdv">${isNum(sig.funding_pct) ? Math.round(Number(sig.funding_pct) * 100) + "%" : "—"}</span></div>` +
        `</div>` +
        `<p class="sd-stamp">${esc(sig.execution || "")}<br>Signal feeds the paper account. Real-money execution is CLI-only and gated (see Live &amp; Risk).</p>`;
    }

    // Price/EMA + funding charts from recent features
    const feats = (d && d.paper && d.paper.recent_features) || [];
    const priceSeries = [];
    const mk = (name, color, key, extra) => {
      const points = feats.map((row, i) => [i, row[key]]).filter((p) => isNum(p[1]));
      return Object.assign({ name, color, points, fmt: (v) => fmtPrice(v) }, extra || {});
    };
    if (feats.length) {
      priceSeries.push(mk("BTC close", C.ink, "close", { width: 2.3 }));
      priceSeries.push(mk("EMA fast", C.rust, "ema_fast"));
      priceSeries.push(mk("EMA slow", C.green, "ema_slow"));
      priceSeries.push(mk("SMA trend", C.ash, "sma_trend", { dashed: true }));
      $("#sig-price-legend").innerHTML = makeLegend([
        { name: "Close", color: C.ink },
        { name: "EMA fast", color: C.rust },
        { name: "EMA slow", color: C.green },
        { name: "SMA trend", color: C.ash, dashed: true },
      ]);
      const dateLabel = (i) => {
        const row = feats[i];
        return row ? fmtDate(row.date) : "";
      };
      renderChart($("#sig-price-chart"), {
        height: 290,
        xType: "index",
        series: priceSeries,
        yFormat: (v) => fmtCompactUsd(v),
        xTickLabel: (i) => {
          const row = feats[i];
          return row ? fmtDayMonth(row.date) : "";
        },
        xLabel: dateLabel,
        ariaLabel: "BTC daily close with EMA fast, EMA slow, and SMA trend over the last 180 completed daily candles",
      });
      const p = (r && r.strategy.params) || (d && d.params) || {};
      renderChart($("#sig-funding-chart"), {
        height: 140,
        xType: "index",
        includeZero: true,
        yDomain: [0, 1],
        yTicks: [0, 0.25, 0.5, 0.75, 1],
        series: [{ name: "Funding percentile", color: C.rust, points: feats.map((row, i) => [i, row.funding_pct]).filter((p) => isNum(p[1])), fmt: (v) => Math.round(v * 100) + "%", width: 1.8 }],
        hlines: [{ y: p.short_funding_pct != null ? p.short_funding_pct : 0.8, label: `${Math.round((p.short_funding_pct != null ? p.short_funding_pct : 0.8) * 100)}% short gate`, color: C.red }],
        yFormat: (v) => Math.round(v * 100) + "%",
        xTickCount: 6,
        xTickLabel: (i) => {
          const row = feats[i];
          return row ? fmtDayMonth(row.date) : "";
        },
        xLabel: dateLabel,
        ariaLabel: "Seven-day funding percentile over the last 180 completed daily candles with the 80 percent short gate",
        padLeft: 46,
      });
    } else {
      $("#sig-price-chart").innerHTML = '<div class="chart-empty">No feature history yet — run a paper cycle after the server starts.</div>';
      $("#sig-funding-chart").innerHTML = "";
    }

    // Rules, params, excluded, pattern lab
    if (!r) return;
    const st = r.strategy;
    $("#strategy-rules").innerHTML = st.rules
      .map((rule) => {
        // Split off a trailing parameter-like clause for visual hierarchy when present.
        return `<li><strong>${esc(rule.name)}</strong>${esc(rule.detail)}</li>`;
      })
      .join("");
    const p = st.params;
    const fee = st.fees_modeled;
    const paramRows = [
      ["EMA fast / slow", `${p.ema_fast} / ${p.ema_slow}`],
      ["Trend SMA", `${p.sma_trend} days`],
      ["Vol lookback", `${p.vol_lookback} days`],
      ["Target volatility", `${Math.round(p.target_vol * 100)}% annualised`],
      ["Scale bounds", `${p.min_scale.toFixed(2)}× – ${p.max_leverage.toFixed(2)}×`],
      ["Funding lookback", `${p.funding_lookback_days} days`],
      ["Funding rank window", `${p.funding_rank_window} days`],
      ["Short size / gate", `${Math.round(p.short_size * 100)}% risk · ≥ ${Math.round(p.short_funding_pct * 100)}th pct`],
      ["Taker fee", `${(fee.taker * 100).toFixed(3)}%`],
      ["Slippage model", `${(fee.slippage * 100).toFixed(3)}%`],
    ];
    $("#strategy-params").innerHTML =
      `<dl class="params-grid">` + paramRows.map(([k, v]) => `<div class="param"><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join("") + `</dl>` +
      `<p class="fine" style="margin-top:10px">All-in cost modeled at ${(fee.round_trip * 100).toFixed(3)}% per side. Funding in backtest: ${esc(fee.funding)}.</p>`;
    $("#strategy-excluded").innerHTML = (st.excluded || []).map((x) => `<li>${esc(x)}</li>`).join("");

    $("#pattern-lab").innerHTML =
      `<table class="data"><thead><tr><th>Pattern / regime</th><th>Family</th><th class="num">Samples</th><th class="num">Fwd 7d mean</th><th class="num">Win rate</th><th class="num">Edge vs base</th><th>Verdict</th><th>In strategy</th></tr></thead><tbody>` +
      r.pattern_lab
        .map((x) => {
          const v = x.verdict || "";
          const badge = v.startsWith("Positive") ? "badge-warn" : v.startsWith("Negative") ? "badge-bad" : "";
          return `<tr class="${x.used_in_strategy ? "is-highlight" : ""}"><td><strong>${esc(x.name)}</strong></td><td class="mono">${esc(x.family)}</td><td class="num">${fmtInt(x.samples)}</td><td class="num ${signClass(x.fwd7_mean)}">${fmtPct(x.fwd7_mean, 2, true)}</td><td class="num">${fmtPct(x.win_rate, 0)}</td><td class="num ${signClass(x.edge_vs_base)}">${fmtPct(x.edge_vs_base, 2, true)}</td><td><span class="badge ${badge}">${esc(v)}</span></td><td>${x.used_in_strategy ? '<span class="badge badge-used">Used</span>' : '<span class="badge">Diagnostic</span>'}</td></tr>`;
        })
        .join("") +
      `</tbody></table>`;
  }

  // ------------------------------------------------------- render: activity
  const ACT_LABELS = {
    cycle_start: "CYCLE START",
    market_check: "PRICE CHECK",
    signal: "SIGNAL",
    signal_reason: "WHY",
    funding: "FUNDING",
    paper_trade: "PAPER TRADE",
    no_trade: "NO TRADE",
    cycle_done: "CYCLE DONE",
    cycle_error: "CYCLE ERROR",
    engine_online: "ENGINE ONLINE",
    engine_start_change: "ENGINE START",
    engine_pause: "ENGINE PAUSE",
    server_manual: "ENGINE OFF",
    account_reset: "ACCOUNT RESET",
    account_reset_done: "RESET DONE",
  };

  function fmtClock(v) {
    const d = toDate(v);
    if (isNaN(d.getTime())) return "—";
    return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}:${String(d.getUTCSeconds()).padStart(2, "0")} UTC`;
  }

  function renderPaperActivity(d) {
    const box = $("#paper-activity");
    const meta = $("#paper-activity-meta");
    if (!box) return;
    const a = (d && d.activity) || {};
    const entries = a.entries || [];
    if (meta) {
      meta.innerHTML = entries.length
        ? `${fmtInt(a.total != null ? a.total : entries.length)} stored · newest first · latest ${fmtInt(entries.length)} shown<br>full log: <code>${esc(a.file || "runtime/paper_activity.jsonl")}</code>`
        : "";
    }
    if (!entries.length) {
      box.innerHTML = `<li class="activity-empty">No activity recorded yet. Start auto trading or click “Run once now”; every price check, signal evaluation, funding application, no-trade decision and paper order will be listed here.</li>`;
      return;
    }
    let html = "";
    let lastDay = null;
    entries.forEach((e) => {
      const day = fmtDate(e.at);
      if (day !== lastDay) {
        html += `<li class="activity-day"><span>${esc(day)}</span></li>`;
        lastDay = day;
      }
      const level = ["trade", "warn", "error"].includes(e.level) ? e.level : "info";
      const label = ACT_LABELS[e.event] || String(e.event || "LOG").replace(/_/g, " ").toUpperCase();
      html += `<li class="activity-item is-${level}"><span class="act-time" title="${esc(fmtDateTime(e.at))}">${esc(fmtClock(e.at))}</span><span class="act-tag tag-${level}">${esc(label)}</span><span class="act-msg">${esc(e.message)}</span></li>`;
    });
    box.innerHTML = html;
  }

  // ------------------------------------------------------------- render: paper
  function renderPaper() {
    const d = state.dashboard;
    if (!d) return;
    const p = d.paper;
    if (!p) return;

    // Summary KPIs
    const kpi = (label, value, sub, tone) => `<div class="kpi"><div class="kpi-label">${esc(label)}</div><div class="kpi-value ${tone || ""}">${value}</div><div class="kpi-sub">${sub || ""}</div></div>`;
    const posTone = p.position_side === "LONG" ? "pos" : p.position_side === "SHORT" ? "neg" : "";
    $("#paper-summary").innerHTML =
      kpi("Paper equity", fmtUsd(p.equity), `started ${fmtUsd(p.starting_equity)} · ${fmtPct(p.total_return, 2, true)}`, signClass(p.total_return)) +
      kpi("Position", `${p.position_side} <span style="font-family:var(--font-mono);font-size:0.8rem">${fmtWeight(p.position_weight)}</span>`, `${Number(p.units || 0).toFixed(6)} BTC`, posTone) +
      kpi("Notional at mark", fmtUsd(p.position_notional), p.mark ? `mark ${fmtPrice(p.mark)}` : "no mark yet") +
      kpi("Fees paid", fmtUsd(p.fees_paid, 4), "all-in, cumulative") +
      kpi("Funding (net)", fmtUsd(p.funding_paid, 4), "positive = paid, negative = received") +
      kpi("Last target date", esc(p.last_target_date || "—"), `target weight ${fmtWeight(p.target_weight)}`);

    renderPaperActivity(d);

    // Position card
    const lc = p.last_cycle || {};
    const m = p.latest_market;
    const positionCard = $("#paper-position-card");
    positionCard.innerHTML =
      `<p class="kicker">Open position &amp; state</p><h3 class="card-title">${p.halted ? "Account halted" : p.position_side === "FLAT" ? "Flat — no exposure" : `${esc(p.position_side)} ${fmtWeight(p.position_weight)}`}</h3>` +
      `<div class="paper-position-list">` +
      [
        ["Side", p.position_side],
        ["Weight", fmtWeight(p.position_weight)],
        ["Size", `${Number(p.units || 0).toFixed(8)} BTC`],
        ["Notional", fmtUsd(p.position_notional)],
        ["Mark", p.mark ? fmtPrice(p.mark) + (m ? ` · ${fmtTime(m.fetched_at)}` : "") : "—"],
        ["Target weight", fmtWeight(p.target_weight)],
        ["Last target date", esc(p.last_target_date || "—")],
        ["Completed daily close", m ? `${fmtUsd(m.last_completed_daily_close)} · ${esc(m.last_completed_daily_date)}` : "—"],
        ["Fees / funding paid", `${fmtUsd(p.fees_paid, 4)} / ${fmtUsd(p.funding_paid, 4)}`],
        ["Last snapshot applied", lc.at ? `${fmtDateTime(lc.at)}${lc.executed ? " · rebalanced" : ""}` : fmtDateTime(p.updated_at)],
        ["Next action", esc(p.next_action || "")],
      ]
        .map(([k, v]) => `<div class="pp-row"><span class="pp-label">${esc(k)}</span><span class="pp-val">${v}</span></div>`)
        .join("") +
      `</div>` +
      (p.halted ? '<p class="fine" style="color:var(--no-ink);margin-top:10px">Paper equity reached zero. Reset the account to continue testing; on a real account this would be a liquidation.</p>' : "");

    // Equity chart
    const hist = p.history || [];
    $("#paper-equity-legend").innerHTML = makeLegend([{ name: "Paper equity", color: C.rust }]);
    const histPoints = hist.map((h) => [h.t, h.equity]);
    const paperSeries = [{ name: "Paper equity", color: C.rust, points: histPoints, area: true, fmt: (v) => fmtUsd(v, 4) }];
    renderChart($("#paper-equity"), {
      height: 290,
      series: paperSeries,
      includeZero: false,
      yFormat: (v) => fmtUsd(v, 2),
      empty: "No history points yet. Run a paper cycle to record the first mark.",
      tooltip: (x, get) => {
        const eq = get(paperSeries[0]);
        const h = hist.find((row) => row.t === x);
        if (eq == null && !h) return "";
        return `<span class="tip-row"><span class="tn"><span class="tip-dot" style="background:${C.rust}"></span>Equity</span><span class="tv">${fmtUsd(eq, 4)}</span></span>` + (h ? `<span class="tip-row"><span class="tn">BTC mark</span><span class="tv">${fmtPrice(h.price)}</span></span><span class="tip-row"><span class="tn">Position</span><span class="tv">${fmtWeight(h.weight)}</span></span>` : "");
      },
      xLabel: (x) => fmtDateTime(x),
      ariaLabel: "Paper account equity over time",
    });

    // Trades table
    const trades = p.trades || [];
    $("#paper-trades").innerHTML = trades.length
      ? `<table class="data"><thead><tr><th>Time (UTC)</th><th>Action</th><th class="num">Price</th><th class="num">Size (BTC)</th><th class="num">Notional</th><th class="num">Fee</th><th class="num">Equity after</th></tr></thead><tbody>` +
        trades
          .slice(0, 14)
          .map((t) => `<tr><td class="mono">${esc(fmtDateTime(t.time))}</td><td><strong>${esc(t.action)}</strong>${t.target_date ? `<span class="cell-sub">for ${esc(t.target_date)} · target ${fmtWeight(t.target_weight)}</span>` : ""}</td><td class="num">${fmtPrice(t.price)}</td><td class="num">${Number(t.size_btc || 0).toFixed(8)}</td><td class="num">${fmtUsd(t.notional)}</td><td class="num">${fmtUsd(t.fee, 4)}</td><td class="num">${fmtUsd(t.equity_after)}</td></tr>`)
          .join("") +
        `</tbody></table>`
      : `<p class="empty-cell">No paper trades yet. The account trades only when the daily signal changes to a target weight large enough to clear the $10 minimum order. That is a feature, not a bug.</p>`;

    // Skipped table
    const skipped = p.skipped || [];
    $("#paper-skipped").innerHTML = skipped.length
      ? `<table class="data"><thead><tr><th>Time (UTC)</th><th class="mono">Target date</th><th class="num">Target wt.</th><th class="num">Requested</th><th>Why it was skipped</th></tr></thead><tbody>` +
        skipped
          .slice(0, 8)
          .map((s) => `<tr><td class="mono">${esc(fmtDateTime(s.time))}</td><td class="mono">${esc(s.target_date)}</td><td class="num">${fmtWeight(s.target_weight)}</td><td class="num">${fmtUsd(s.requested_delta_notional)}</td><td>${esc(s.reason)}</td></tr>`)
          .join("") +
        `</tbody></table>`
      : `<p class="empty-cell">Nothing skipped yet. Skips appear here when a target position is below Hyperliquid’s $10 minimum or when drift is too small to justify an order.</p>`;

    // How paper works
    const fm = p.fee_model || {};
    $("#paper-how").innerHTML =
      `<p class="kicker">How the paper account is simulated</p><h3>Honest frictions, no fantasy fills</h3>` +
      `<ul>` +
      `<li><strong>Prices:</strong> Hyperliquid BTC perp mid from the public L2 book. Paper orders are modeled at the mid; no order-book impact beyond the modeled slippage.</li>` +
      `<li><strong>Costs:</strong> ${fmtPct(fm.fee_rate_all_in != null ? fm.fee_rate_all_in : 0.00065, 3)} all-in per side on traded notional (0.045% taker + 0.02% modeled slippage). This matches the backtest.</li>` +
      `<li><strong>Funding:</strong> Hyperliquid’s real hourly funding rates are applied to the held notional at each funding timestamp. Positive funding is a cost to longs and a credit to shorts.</li>` +
      `<li><strong>Minimum order:</strong> opening, increasing or flipping to a target below ${fmtUsd(fm.min_order_notional != null ? fm.min_order_notional : 10, 0)} notional is skipped, just as the exchange would reject it. Closing to flat is treated as a reduce-only order and is always allowed in the model.</li>` +
      `<li><strong>Timing:</strong> the signal is computed only from completed UTC daily candles. The target for a day is executed on the first paper cycle at or after that day’s 00:00 UTC open — if the engine was not running at the open, the fill is at the first available mark, not the open price.</li>` +
      `<li><strong>What it is not:</strong> a guarantee, a backtest rerun, or a record of real orders. Paper results are a forward discipline check on live data; the position stays small and un-levered unless the signal calls for more.</li>` +
      `</ul>`;
  }

  // -------------------------------------------------------------- render: live
  function renderLive() {
    const d = state.dashboard;
    if (!d) return;
    const live = d.live;
    const r = state.report;
    const ready = !!(live && live.ready);
    const gate = $("#live-gates");
    gate.className = "card gate-card" + (ready ? " is-ready" : "");
    gate.innerHTML =
      `<div class="gate-head">${ready ? ICON_UNLOCK : ICON_LOCK}<div><p class="kicker">Live execution gate</p><h3 class="card-title" style="margin-top:2px">${ready ? "Gates satisfied — still CLI-only" : "Locked"}</h3></div></div>` +
      `<p class="fine" style="margin-bottom:4px">Network: <code>${esc(live.network)}</code> · Cross-margin leverage ceiling <code>${esc(live.max_leverage)}×</code> · Min order <code>${fmtUsd(live.min_order_notional, 0)}</code></p>` +
      `<ul class="gate-list">` +
      (live.checks || [])
        .map((c) => `<li class="gate-item ${c.pass ? "is-pass" : "is-fail"}">${c.pass ? ICON_CHECK : ICON_CROSS}<span>${esc(c.label)} <span class="badge ${c.pass ? "badge-good" : ""}" style="margin-left:4px">${c.pass ? "Set" : "Missing"}</span></span></li>`)
        .join("") +
      `</ul>` +
      `<p class="gate-note">${esc(live.note || "")}</p>`;

    $("#live-steps").innerHTML =
      `<p class="kicker">If you ever choose to arm it</p><h3>Four gates, then an explicit CLI order</h3>` +
      `<p>This dashboard never sees a private key and cannot place a live order. The steps below are the only supported path; run them yourself in a terminal on this machine. Start on testnet. Note that the Hyperliquid testnet faucet requires a prior mainnet deposit.</p>` +
      `<pre class="code-block"><span class="cm"># 1) Install (once)</span>\npip install -r requirements.txt\n\n<span class="cm"># 2) Dry run — reads account state, sends NO order</span>\n$env:HL_NETWORK="testnet"\n$env:HL_ACCOUNT_ADDRESS="0x...your main account..."\n$env:HL_API_PRIVATE_KEY="0x...agent wallet key — never the master key..."\n$env:LIVE_TRADING_CONFIRMED="YES_I_ACCEPT_RISK"\npython -m quantdesk.cli live-execute\n\n<span class="cm"># 3) After reviewing the dry-run plan, send for real</span>\n$env:QUANTDESK_LIVE_EXECUTE_TOKEN="confirm-this-session"\npython -m quantdesk.cli live-execute --confirm-live</pre>` +
      `<p>Swap <code>HL_NETWORK</code> to <code>mainnet</code> only after the testnet path works. The CLI plans from the latest completed daily signal and current account value, rounds size to BTC lot decimals, blocks opening/flip legs below $10, and sets cross-margin leverage to the strategy ceiling before sending market orders with a 1% slippage cap. Reduce-only closes are always allowed by the planner.</p>`;

    // Risk facts
    const mc5 = r ? (r.monte_carlo.horizons || []).find((h) => h.years === 5) : null;
    const hit = r ? r.summary.hit_100 : null;
    const oos = r ? r.canonical.subperiods.find((x) => x.label === "Out-of-sample") : null;
    $("#risk-facts").innerHTML =
      `<p class="kicker">The arithmetic of $10 → $100</p><h3>Ten times is a multi-year, high-variance ask</h3>` +
      `<ul>` +
      `<li><strong>Time:</strong> the canonical backtest first touched $100 on ${hit && hit.hit ? esc(fmtDate(hit.date)) : "—"}, ${hit && hit.days ? fmtInt(hit.days) : "—"} days after the sample started${oos ? `, and the 2025–2026 out-of-sample window returned only ${fmtMult(oos.final_multiple)}` : ""}.</li>` +
      `<li><strong>Drawdown:</strong> ${r ? fmtPct(r.summary.canonical_max_dd, 1) : "—"} peak-to-trough in-sample; expect long flat or losing stretches. Bootstrap estimate: median max drawdown ${mc5 ? fmtPct(mc5.median_max_dd, 1) : "—"} over 5 years, with a ${mc5 ? Math.round(mc5.p_hit_target * 100) + "%" : "—"} chance of touching $100 only if the future resembles the 2020–2026 return distribution (median final ${mc5 ? fmtUsd(mc5.median_final) : "—"}).</li>` +
      `<li><strong>Minimum order:</strong> Hyperliquid requires at least $10 per order. At roughly $45,000 BTC, a 1.0× target on a $10 account truncates to 0.00022 BTC = $9.90 and is skipped by the planner; an account needs a target above ~1.04× or more equity for smooth execution. With $10, many small rebalances are impossible.</li>` +
      `<li><strong>Leverage &amp; liquidation:</strong> account leverage is capped at ${live.max_leverage}× and position weight at ${d.params ? d.params.max_leverage : 1.5}×. A 1.5× long is wiped out by roughly a 66% adverse move before fees and funding; gaps, oracle issues and auto-deleveraging can make that worse.</li>` +
      `<li><strong>Execution gaps:</strong> signals are daily; real fills happen at the first cycle after 00:00 UTC at the available market price and can differ materially from the backtest’s open. Paper fills at mid plus 0.065%.</li>` +
      `</ul>`;

    $("#kill-switch").innerHTML =
      `<p class="kicker">Kill switch &amp; operational security</p><h3>Stop live orders without touching the market</h3>` +
      `<p>Create the kill-switch file from the project root. While it exists, <code>live-execute</code> refuses to send any order; the paper engine and dashboard keep working. Remove the file only when you intend to re-arm.</p>` +
      `<pre class="code-block"><span class="cm"># PowerShell — engage kill switch</span>\nNew-Item runtime\\KILL -ItemType File -Force\n\n<span class="cm"># PowerShell — re-arm live execution (all env gates still required)</span>\nRemove-Item runtime\\KILL</pre>` +
      `<ul>` +
      `<li>Create a dedicated <strong>API / agent wallet</strong> on Hyperliquid and use only that key here. Never paste your master wallet private key or seed phrase into any file, browser form, or chat.</li>` +
      `<li>Set keys as terminal environment variables or in your OS secret store, never in this repository. This local server binds <code>127.0.0.1</code>, reads no keys, and has no live-order route; the CLI is the only path that signs orders.</li>` +
      `<li>An agent wallet can trade but cannot withdraw; still, revoke it in the Hyperliquid UI if it leaks. Keep only trading capital in the trading account.</li>` +
      `<li>Review the dry-run plan (<code>python -m quantdesk.cli live-execute</code>) before every live session. If anything is unexpected, engage the kill switch and do nothing.</li>` +
      `</ul>`;

    const disc = (r && r.disclosures) || [
      "Backtests are hypotheses, not predictions. Past performance does not guarantee future results.",
    ];
    $("#disclosures").innerHTML =
      `<p class="kicker">Disclosures</p><h3>What this tool does not promise</h3>` +
      `<ul>` +
      disc.map((x) => `<li>${esc(x)}</li>`).join("") +
      `<li>Nothing here is financial, tax or legal advice. You are responsible for any live trade, for Hyperliquid account setup, and for complying with the laws that apply to you.</li>` +
      `<li>Paper results use modeled costs and mid-price fills; real execution involves spread, slippage, partial fills and funding that can differ from the model.</li>` +
      `<li>The $10 → $100 target is an aspiration for testing the process, not a forecast. If the evidence does not justify risking money, do not.</li>` +
      `</ul>`;
  }

  // ------------------------------------------------------------------ tabs
  function setTab(tab, opts) {
    const tabs = $$(".tab-btn").map((b) => b.dataset.tab);
    if (!tabs.includes(tab)) tab = "overview";
    state.tab = tab;
    $$(".tab-btn").forEach((btn) => {
      const active = btn.dataset.tab === tab;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-selected", active ? "true" : "false");
      btn.tabIndex = active ? 0 : -1;
    });
    $$(".panel").forEach((panel) => {
      panel.hidden = panel.dataset.panel !== tab;
    });
    if (!opts || !opts.silent) {
      try {
        history.replaceState(null, "", "#" + tab);
      } catch (err) {
        /* file:// or restricted context — ignore */
      }
    }
    if (!opts || !opts.noScroll) {
      window.scrollTo({ top: 0, behavior: "auto" });
    }
    // Charts rendered while hidden can have zero-size quirks only if they rely on bounding boxes;
    // our SVG viewBox is size-independent, but re-render the active tab for fresh hover state.
    renderAll();
  }

  function bindTabs() {
    $$(".tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => setTab(btn.dataset.tab));
      btn.addEventListener("keydown", (evt) => {
        const tabs = $$(".tab-btn");
        const idx = tabs.indexOf(btn);
        let next = null;
        if (evt.key === "ArrowRight") next = tabs[(idx + 1) % tabs.length];
        else if (evt.key === "ArrowLeft") next = tabs[(idx - 1 + tabs.length) % tabs.length];
        else if (evt.key === "Home") next = tabs[0];
        else if (evt.key === "End") next = tabs[tabs.length - 1];
        if (next) {
          evt.preventDefault();
          next.focus();
          setTab(next.dataset.tab);
        }
      });
    });
    document.addEventListener("click", (evt) => {
      const target = evt.target.closest("[data-goto]");
      if (target) {
        evt.preventDefault();
        setTab(target.dataset.goto);
      }
    });
    $$(".seg-btn[data-series]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.dataset.series;
        state.visibleSeries[key] = !state.visibleSeries[key];
        renderPerformance();
      });
    });
  }

  // ------------------------------------------------------------------ render
  function renderAll() {
    const d = state.dashboard;
    if (!d) return;
    try {
      renderTicker();
      renderOverview();
      renderPerformance();
      renderStrategy();
      renderPaper();
      renderPaperControls();
      renderPaperStatus();
      renderLive();
    } catch (err) {
      // A rendering bug must not masquerade as a network outage or leave the page silent.
      console.error("Dashboard render error", err);
      setGlobalAlert(`Dashboard rendering hit an error: ${err && err.message ? err.message : err}. Reload the page; if it persists, check the browser console.`, false);
    }
  }

  // ------------------------------------------------------------------- load
  async function loadAll(silent) {
    if (!silent) setConn(false, "Connecting…");
    try {
      const [dash, report] = await Promise.all([
        fetchJSON("/api/dashboard"),
        fetchJSON("/api/backtest").catch((err) => (err && err.message && /404|No backtest/.test(err.message) ? null : Promise.reject(err))),
      ]);
      state.dashboard = dash;
      state.report = report;
      state.lastLoadedAt = new Date();
      state.loadError = null;
      setConn(true, "Local server · " + fmtTime(dash.server_time));
      const issue = $("#issue-date");
      if (issue) issue.textContent = fmtDate(dash.server_time);
      setGlobalAlert("");
      renderAll();
    } catch (err) {
      state.loadError = err;
      setConn(false, "Server offline or API error");
      setGlobalAlert(`Could not reach the local QuantDesk server: ${err.message}. Start it with: python -m quantdesk.cli serve`, false);
      if (!silent) toast("Could not load dashboard data.");
    }
  }

  // ---------------------------------------------------------- paper controls
  function setPaperBusy(busy, message) {
    state.paperBusy = busy;
    ["#paper-auto", "#paper-run", "#paper-refresh", "#paper-reset"].forEach((sel) => {
      const el = $(sel);
      if (el) el.disabled = busy;
    });
    if (busy) {
      const errBox = $("#paper-error");
      if (errBox) errBox.hidden = true;
      const status = $("#paper-status");
      if (status) {
        status.className = "status-line is-busy";
        status.innerHTML = `<span class="status-dot"></span><span class="status-text"><span class="status-head">${esc(message || "Working?")}</span></span>`;
      }
    } else {
      renderPaperControls();
    }
  }

  function renderPaperControls() {
    const d = state.dashboard;
    const btn = $("#paper-auto");
    if (!d || !btn) return;
    const eng = d.engine || {};
    const manual = !eng.loop_running;
    btn.disabled = state.paperBusy || manual;
    btn.classList.remove("btn-primary", "btn-ghost", "btn-danger-ghost");
    if (manual) {
      btn.textContent = "Auto trading off (--no-engine)";
      btn.classList.add("btn-ghost");
      btn.title = "The server was started with --no-engine. Restart it without --no-engine to enable automatic paper trading.";
    } else if (eng.enabled) {
      btn.textContent = "Pause auto trading";
      btn.classList.add("btn-ghost");
      btn.title = "Pause automatic paper cycles. ?Run once now? still works while paused.";
    } else {
      btn.textContent = "Start auto trading";
      btn.classList.add("btn-primary");
      btn.title = "Start automatic paper cycles every 15 minutes and run one cycle now.";
    }
  }

  function renderPaperStatus(extra) {
    const d = state.dashboard;
    const status = $("#paper-status");
    if (!d || !status) return;
    const p = d.paper;
    const eng = d.engine || {};
    const lc = eng.last_cycle;
    const running = !!(eng.enabled && eng.loop_running);
    const manual = !eng.loop_running;
    const intervalMin = Math.round((eng.interval_s || 900) / 60);

    // Persistent, visible error banner for the last automatic/manual cycle failure.
    const errBox = $("#paper-error");
    if (errBox) {
      if (eng.last_error) {
        errBox.hidden = false;
        errBox.innerHTML =
          `<strong>Paper engine error:</strong> ${esc(eng.last_error)}` +
          `<span class="alert-sub">${running ? `Auto paper trading is still enabled and will retry at its next cycle (about every ${intervalMin} min). ` : ""}` +
          `You can also retry with ?Run once now?. If this is a network error, check your internet connection and use ?Refresh live data?. The paper account has not lost any recorded state.</span>`;
      } else {
        errBox.hidden = true;
        errBox.textContent = "";
      }
    }

    status.className = "status-line" + (running ? " is-running" : manual ? "" : " is-paused");
    let head;
    if (manual) {
      head = `<strong>Auto paper trading: OFF</strong> ? the server was started with <code>--no-engine</code>. Use ?Run once now? for a manual cycle.`;
    } else if (running) {
      head = `<strong>Auto paper trading: RUNNING</strong> ? cycles every ${intervalMin} min; the next cycle also runs after a UTC day rolls over.`;
    } else {
      head = `<strong>Auto paper trading: PAUSED</strong> ? no automatic cycles. ?Run once now? still works, or click ?Start auto trading?.`;
    }
    const parts = [];
    if (extra) parts.push(esc(extra));
    if (lc && lc.at) {
      const dur = Number(lc.duration_s || 0).toFixed(1);
      parts.push(lc.ok === false ? `last cycle failed at ${esc(fmtDateTime(lc.at))} (${dur}s)` : `last cycle ${esc(fmtDateTime(lc.at))} (${dur}s${lc.executed ? ", rebalanced" : ", no trade"})`);
    } else if (running || !manual) {
      parts.push("no engine cycle has run yet in this session");
    }
    if (p) parts.push(`account updated ${esc(fmtDateTime(p.updated_at))}`);
    status.innerHTML =
      `<span class="status-dot" aria-hidden="true"></span><span class="status-text"><span class="status-head">${head}</span>` +
      (parts.length ? `<span class="status-sub">${parts.join(" ? ")}</span>` : "") +
      `</span>`;
  }

  async function paperAction(kind) {
    if (state.paperBusy) return;
    if (kind === "reset") {
      if (!window.confirm("Reset the paper account to $10 flat and clear its history? This cannot be undone.")) return;
    }
    const headers = { "Content-Type": "application/json", "X-QuantDesk": "1" };
    const busyMsg =
      kind === "start"
        ? "Starting auto paper trading and running the first cycle?"
        : kind === "pause"
          ? "Pausing auto paper trading?"
          : kind === "refresh"
            ? "Fetching fresh Hyperliquid candles and funding, then running the paper cycle (can take ~20 seconds)?"
            : kind === "reset"
              ? "Resetting the paper account and running a cycle?"
              : "Running a paper cycle on the latest cached market data?";
    setPaperBusy(true, busyMsg);
    try {
      let data;
      if (kind === "start") {
        data = await fetchJSON("/api/engine/start", { method: "POST", headers, body: "{}", timeoutMs: 60000 });
      } else if (kind === "pause") {
        data = await fetchJSON("/api/engine/pause", { method: "POST", headers, body: "{}", timeoutMs: 60000 });
      } else if (kind === "refresh") {
        data = await fetchJSON("/api/engine/refresh", { method: "POST", headers, body: "{}", timeoutMs: 90000 });
      } else if (kind === "reset") {
        data = await fetchJSON("/api/paper/reset", { method: "POST", headers, body: JSON.stringify({ confirm: "RESET" }), timeoutMs: 90000 });
      } else {
        data = await fetchJSON("/api/paper/run", { method: "POST", headers, body: "{}", timeoutMs: 60000 });
      }
      if (data && data.dashboard) state.dashboard = data.dashboard;
      else if (data && data.ok) state.dashboard = data;
      renderAll();
      if (data && data.warning) toast(data.warning);
      const cycle = data && data.cycle;
      if (kind === "start") {
        if (!(data && data.warning)) toast(cycle && cycle.execution && cycle.execution.executed ? `Auto paper trading started ? paper order: ${cycle.execution.trade.action}` : "Auto paper trading started ? first cycle complete.");
      } else if (kind === "pause") {
        toast("Auto paper trading paused. ?Run once now? still works.");
      } else if (kind === "reset") {
        toast("Paper account reset to $10 flat.");
      } else if (cycle && cycle.execution && cycle.execution.executed) {
        toast(`Paper order: ${cycle.execution.trade.action}`);
      } else if (!(data && data.warning)) {
        toast("Paper cycle complete ? no trade needed.");
      }
      const afterReq =
        kind === "start"
          ? "Auto paper trading started"
          : kind === "pause"
            ? "Auto paper trading paused"
            : kind === "refresh"
              ? "Fresh Hyperliquid data fetched"
              : kind === "reset"
                ? "Account reset"
                : "Paper cycle complete";
      // Do not erase an engine error banner: renderPaperStatus decides what to show.
      if (!(data && data.warning)) renderPaperStatus(afterReq);
    } catch (err) {
      if (err.payload && err.payload.dashboard) {
        state.dashboard = err.payload.dashboard;
      }
      if (state.dashboard) renderAll();
      const status = $("#paper-status");
      if (status) {
        status.className = "status-line is-error";
        status.innerHTML = `<span class="status-dot" aria-hidden="true"></span><span class="status-text"><span class="status-head">Action failed: ${esc(err.message)}</span><span class="status-sub">Nothing was sent to any exchange. Fix the issue above and try again.</span></span>`;
      }
      toast("Paper action failed: " + err.message);
    } finally {
      setPaperBusy(false);
    }
  }

  function bindPaperControls() {
    const autoBtn = $("#paper-auto");
    const run = $("#paper-run");
    const refresh = $("#paper-refresh");
    const reset = $("#paper-reset");
    if (autoBtn) {
      autoBtn.addEventListener("click", () => {
        const eng = state.dashboard && state.dashboard.engine;
        if (!eng || !eng.loop_running) {
          toast("Auto paper trading is unavailable because the server was started with --no-engine. Restart without --no-engine.");
          return;
        }
        paperAction(eng.enabled ? "pause" : "start");
      });
    }
    if (run) run.addEventListener("click", () => paperAction("run"));
    if (refresh) refresh.addEventListener("click", () => paperAction("refresh"));
    if (reset) reset.addEventListener("click", () => paperAction("reset"));
  }

  // --------------------------------------------------------------- bootstrap
  function init() {
    bindTabs();
    bindPaperControls();
    const initial = (location.hash || "").replace("#", "") || "overview";
    state.tab = ["overview", "performance", "strategy", "paper", "live"].includes(initial) ? initial : "overview";
    $$(".tab-btn").forEach((btn) => {
      const active = btn.dataset.tab === state.tab;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-selected", active ? "true" : "false");
      btn.tabIndex = active ? 0 : -1;
    });
    $$(".panel").forEach((panel) => {
      panel.hidden = panel.dataset.panel !== state.tab;
    });
    loadAll(false).then(() => renderPaperStatus());
    // Keep the dashboard fresh without hammering the server or Hyperliquid.
    setInterval(() => {
      if (state.paperBusy) return;
      loadAll(true).then(() => {
        if (!state.paperBusy) renderPaperStatus();
      });
    }, 60000);
    // Reveal the paper status line once the initial load resolves, even if it errored.
    setTimeout(() => {
      if (state.dashboard) renderPaperStatus();
    }, 400);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
