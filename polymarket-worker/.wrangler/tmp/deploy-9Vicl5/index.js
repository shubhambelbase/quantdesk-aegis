var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// src/html.js
function esc(v) {
  return String(v ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}
__name(esc, "esc");
function num(v, fallback = null) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}
__name(num, "num");
function usd(v, digits = 2, sign = false) {
  const n = num(v);
  if (n == null) return "-";
  const body = Math.abs(n).toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits
  });
  if (n < 0) return `-$${body}`;
  return sign ? `+$${body}` : `$${body}`;
}
__name(usd, "usd");
function pct(v, digits = 1, sign = true) {
  const n = num(v);
  if (n == null) return "-";
  const p = sign && n > 0 ? "+" : "";
  return `${p}${(n * 100).toFixed(digits)}%`;
}
__name(pct, "pct");
function cents(v) {
  const n = num(v);
  if (n == null) return "-";
  return `${(n * 100).toFixed(1)}\xA2`;
}
__name(cents, "cents");
function fmtDt(iso) {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "-";
  return d.toISOString().replace("T", " ").slice(0, 16) + " UTC";
}
__name(fmtDt, "fmtDt");
function fmtTime(iso) {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "-";
  return d.toISOString().slice(11, 19) + " UTC";
}
__name(fmtTime, "fmtTime");
function renderSvgChart(snapshots, startEq) {
  const pts = (snapshots || []).filter(
    (p) => num(p.equity) != null && p.ts && !Number.isNaN(Date.parse(p.ts))
  );
  if (!pts.length) {
    return '<p class="muted">No balance history yet. The first 5-minute check will plot the first point.</p>';
  }
  const W = 960;
  const H = 260;
  const L = 66;
  const R = 18;
  const T = 18;
  const B = 32;
  const vals = pts.map((p) => Number(p.equity));
  let lo = Math.min(...vals, startEq);
  let hi = Math.max(...vals, startEq);
  if (hi - lo < 1e-6) {
    hi = lo + 1;
    lo = Math.max(0, lo - 0.5);
  }
  const pad = (hi - lo) * 0.1;
  lo = Math.max(0, lo - pad);
  hi = hi + pad;
  const ts = pts.map((p) => Date.parse(p.ts));
  const t0 = Math.min(...ts);
  const t1 = Math.max(...ts);
  const span = t1 - t0 || 1;
  const x = /* @__PURE__ */ __name((t) => t1 === t0 ? L + (W - L - R) / 2 : L + (t - t0) / span * (W - L - R), "x");
  const y = /* @__PURE__ */ __name((v) => T + (hi - v) / (hi - lo) * (H - T - B), "y");
  const parts = [
    `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Polymarket paper account balance over time" preserveAspectRatio="xMidYMid meet">`
  ];
  for (let i = 0; i < 5; i++) {
    const v = lo + (hi - lo) * i / 4;
    const yy = y(v);
    parts.push(`<line x1="${L}" y1="${yy.toFixed(1)}" x2="${W - R}" y2="${yy.toFixed(1)}" class="grid"/>`);
    parts.push(`<text x="${L - 8}" y="${(yy + 3.5).toFixed(1)}" text-anchor="end" class="axis">${esc(usd(v))}</text>`);
  }
  if (startEq >= lo && startEq <= hi) {
    const sy = y(startEq);
    parts.push(`<line x1="${L}" y1="${sy.toFixed(1)}" x2="${W - R}" y2="${sy.toFixed(1)}" class="start-line"/>`);
    parts.push(`<text x="${W - R}" y="${(sy - 5).toFixed(1)}" text-anchor="end" class="start-label">start ${esc(usd(startEq))}</text>`);
  }
  const coords = pts.map((p, i) => [x(ts[i]), y(vals[i])]);
  if (coords.length > 1) {
    const line = coords.map(([cx, cy], i) => `${i === 0 ? "M" : "L"}${cx.toFixed(1)},${cy.toFixed(1)}`).join(" ");
    const area = `${line} L${coords[coords.length - 1][0].toFixed(1)},${H - B} L${coords[0][0].toFixed(1)},${H - B} Z`;
    parts.push(`<path d="${area}" class="area"/>`);
    parts.push(`<path d="${line}" class="line"/>`);
  }
  const [lx, ly] = coords[coords.length - 1];
  parts.push(`<circle cx="${lx.toFixed(1)}" cy="${ly.toFixed(1)}" r="4.2" class="dot"/>`);
  for (const [frac, anchor] of [
    [0, "start"],
    [0.5, "middle"],
    [1, "end"]
  ]) {
    const d = new Date(t0 + span * frac);
    const label = d.toISOString().slice(11, 16) + " UTC";
    parts.push(`<text x="${(L + (W - L - R) * frac).toFixed(1)}" y="${H - 9}" text-anchor="${anchor}" class="axis">${esc(label)}</text>`);
  }
  parts.push("</svg>");
  return parts.join("");
}
__name(renderSvgChart, "renderSvgChart");
function renderOpenTable(rows, simple = false) {
  if (!rows.length) {
    return simple ? '<p class="muted">No open bets right now. Waiting for the next clear Bitcoin Up/Down setup.</p>' : '<p class="muted">No open paper positions.</p>';
  }
  if (simple) {
    const body2 = rows.map((r) => {
      const isUp = String(r.outcome).toLowerCase() === "up";
      const cls = isUp ? "act-open" : "act-close";
      return `<tr>
          <td><span class="trade-action ${cls}">${esc(r.outcome)}</span></td>
          <td>${esc(r.timeframe)}</td>
          <td class="mono">${esc(usd(r.stake_usd))}</td>
          <td class="mono">${esc(cents(r.entry_price))}</td>
          <td class="mono">${esc(fmtDt(r.end_time))}</td>
        </tr>`;
    }).join("");
    return `<div class="table-wrap"><table><thead><tr><th>Bet</th><th>Window</th><th>Amount</th><th>Entry odds</th><th>Closes</th></tr></thead><tbody>${body2}</tbody></table></div>`;
  }
  const body = rows.map((r) => {
    const isUp = String(r.outcome).toLowerCase() === "up";
    const cls = isUp ? "act-open" : "act-close";
    return `<tr>
        <td class="mono">${esc(r.market_slug)}</td>
        <td><span class="trade-action ${cls}">${esc(r.outcome)}</span></td>
        <td class="mono">${esc(usd(r.stake_usd))}</td>
        <td class="mono">${esc(cents(r.entry_price))}</td>
        <td class="mono">${esc(Number(r.shares || 0).toFixed(2))}</td>
        <td class="mono">${esc(usd(r.btc_price_entry))}</td>
        <td class="mono">${esc(fmtDt(r.end_time))}</td>
      </tr>`;
  }).join("");
  return `<div class="table-wrap"><table><thead><tr><th>Market</th><th>Side</th><th>Stake</th><th>Entry</th><th>Shares</th><th>BTC entry</th><th>Ends</th></tr></thead><tbody>${body}</tbody></table></div>`;
}
__name(renderOpenTable, "renderOpenTable");
function renderSettledTable(rows, simple = false) {
  if (!rows.length) {
    return '<p class="muted">No completed rounds yet. Results appear automatically once a market resolves.</p>';
  }
  if (simple) {
    const body2 = rows.slice(0, 12).map((r) => {
      const won = Number(r.pnl_usd || 0) > 0;
      const cls = won ? "act-open" : "act-close";
      const pnlCls = won ? "good" : "bad";
      return `<tr>
          <td class="mono">${esc(fmtDt(r.settled_at))}</td>
          <td><span class="trade-action ${cls}">${won ? "Won" : "Lost"}</span></td>
          <td>Bet ${esc(r.outcome)} (was ${esc(r.winning_outcome || "-")})</td>
          <td class="mono ${pnlCls}">${esc(usd(r.pnl_usd, 2, true))}</td>
        </tr>`;
    }).join("");
    return `<div class="table-wrap"><table><thead><tr><th>When</th><th>Result</th><th>Pick</th><th>Profit / loss</th></tr></thead><tbody>${body2}</tbody></table></div>`;
  }
  const body = rows.map((r) => {
    const won = Number(r.pnl_usd || 0) > 0;
    const cls = won ? "act-open" : "act-close";
    const pnlCls = won ? "good" : "bad";
    return `<tr>
        <td class="mono">${esc(fmtDt(r.settled_at))}</td>
        <td class="mono">${esc(r.market_slug)}</td>
        <td>${esc(r.outcome)} / ${esc(r.winning_outcome || "-")}</td>
        <td><span class="trade-action ${cls}">${won ? "WIN" : "LOSS"}</span></td>
        <td class="mono">${esc(cents(r.entry_price))}</td>
        <td class="mono">${esc(usd(r.payout_usd))}</td>
        <td class="mono ${pnlCls}">${esc(usd(r.pnl_usd, 2, true))}</td>
      </tr>`;
  }).join("");
  return `<div class="table-wrap"><table><thead><tr><th>Settled</th><th>Market</th><th>Bet / Result</th><th>Outcome</th><th>Entry</th><th>Payout</th><th>P&amp;L</th></tr></thead><tbody>${body}</tbody></table></div>`;
}
__name(renderSettledTable, "renderSettledTable");
function renderActivity(entries) {
  if (!entries.length) {
    return '<li class="activity-empty">No activity yet. The next 5-minute check will log here.</li>';
  }
  return entries.map((e) => {
    const lvl = ["trade", "win", "loss", "warn", "error"].includes(e.level) ? e.level : "info";
    const label = String(e.event || "LOG").replaceAll("_", " ").toUpperCase();
    return `<li class="activity-item is-${esc(lvl)}">
        <span class="act-time">${esc(fmtTime(e.ts))}</span>
        <span class="act-tag tag-${esc(lvl)}">${esc(label)}</span>
        <span class="act-msg">${esc(e.message)}</span>
      </li>`;
  }).join("");
}
__name(renderActivity, "renderActivity");
var CSS = `
:root{--canvas:#f6f4ee;--surface:#fff;--subtle:#efece3;--ink:#18181b;--ink2:#45454d;--muted:#5c5851;--line:#dfd9cc;--strong:#c7bfae;--yes:#166534;--yesbg:#e6f2e9;--yesline:#a7d3b2;--no:#991b1b;--nobg:#fbe9e7;--noline:#e9b4ad;--warn:#8a5a08;--warnbg:#fbf3dd;--warnline:#e4d096;--display:"Newsreader",Georgia,"Times New Roman",serif;--sans:"Plus Jakarta Sans",-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;--mono:"JetBrains Mono",ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
*{box-sizing:border-box}body{margin:0;background:var(--canvas);color:var(--ink);font-family:var(--sans);font-size:15px;line-height:1.6;-webkit-font-smoothing:antialiased}
a{color:inherit;text-decoration-color:var(--strong);text-underline-offset:3px}
.top{background:var(--ink);color:var(--canvas);padding:18px 0;border-bottom:1px solid #000}
.top-inner,.shell{max-width:1160px;margin:0 auto;padding:0 26px}
.top-inner{display:flex;justify-content:space-between;align-items:center;gap:14px;flex-wrap:wrap}
.brand{display:flex;align-items:center;gap:12px}
.mark{display:grid;place-items:center;width:38px;height:38px;border:1px solid var(--canvas);font-family:var(--display);font-size:1.05rem;font-weight:600}
.brand-name{font-family:var(--display);font-size:1.25rem;font-weight:600;line-height:1.1}
.brand-sub{display:block;font-family:var(--mono);font-size:.66rem;color:#c9c4ba;margin-top:2px}
.top-actions{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.mode-switch{display:inline-flex;align-items:center;padding:3px;border:1px solid #3f3f46;border-radius:999px;background:#232327;gap:2px}
.mode-btn{appearance:none;border:0;background:transparent;color:#d4d0c8;font-family:var(--sans);font-size:.78rem;font-weight:600;padding:5px 14px;border-radius:999px;cursor:pointer;line-height:1.2}
.mode-btn:hover{color:#fff}
.mode-btn:focus-visible{outline:2px solid #86efac;outline-offset:2px}
.mode-btn[aria-selected="true"]{background:var(--canvas);color:var(--ink)}
.pill{display:inline-flex;align-items:center;gap:7px;padding:5px 11px;border:1px solid #3f3f46;border-radius:999px;font-family:var(--mono);font-size:.64rem;color:var(--canvas)}
.pill .dot{width:6px;height:6px;border-radius:50%;background:#4ade80}
.shell{padding-top:28px;padding-bottom:54px}
.issue{display:flex;justify-content:space-between;gap:14px;flex-wrap:wrap;border-bottom:1px solid var(--line);padding-bottom:12px;margin-bottom:22px;font-family:var(--mono);font-size:.68rem;color:var(--muted)}
.view-panel[hidden]{display:none}
.simple-hero{max-width:780px;margin-bottom:22px}
.simple-balance{font-family:var(--display);font-size:clamp(2.5rem,6vw,4.1rem);font-weight:500;line-height:1.02;letter-spacing:-.025em;margin:10px 0 8px}
.simple-delta{font-family:var(--mono);font-size:.95rem;font-weight:600;margin-left:10px;vertical-align:middle}
.simple-sub{margin:0;color:var(--ink2);font-size:1rem;max-width:650px}
.simple-status-line{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:6px 0 12px}
.simple-grid{display:grid;grid-template-columns:minmax(0,1.25fr) minmax(0,.95fr);gap:20px;align-items:start;margin-bottom:20px}
.panel{background:var(--surface);border:1px solid var(--line);border-radius:6px;padding:20px 22px;margin-bottom:20px;min-width:0}
.simple-grid .panel,.cols .panel{margin-bottom:0}
.panel-head{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;margin-bottom:10px}
.panel h2{font-family:var(--display);font-size:1.35rem;font-weight:600;line-height:1.18;margin:0}
.panel-note{font-family:var(--mono);font-size:.66rem;color:var(--muted);text-align:right;line-height:1.6}
.simple-note{font-size:1rem;line-height:1.55;color:var(--ink);margin:0 0 12px}
.simple-meta{display:flex;gap:18px;flex-wrap:wrap;padding-top:12px;border-top:1px solid var(--line);font-size:.86rem;color:var(--ink2)}
.simple-meta strong{font-family:var(--mono);font-size:.82rem;color:var(--ink)}
.simple-switch-hint{display:flex;justify-content:space-between;align-items:center;gap:14px;flex-wrap:wrap;padding:15px 18px;background:var(--subtle);border:1px solid var(--line);border-radius:6px;font-size:.88rem;color:var(--ink2)}
.simple-switch-hint p{margin:0}
.btn-inline{appearance:none;cursor:pointer;display:inline-flex;align-items:center;padding:7px 14px;border:1px solid var(--ink);border-radius:4px;font-family:var(--sans);font-size:.82rem;font-weight:600;background:var(--surface);color:var(--ink)}
.btn-inline:hover{background:var(--ink);color:var(--canvas)}
.btn-inline:focus-visible{outline:2px solid var(--ink);outline-offset:2px}
.btn-solid{background:var(--ink);color:var(--canvas)}
.btn-solid:hover{background:#333338}
.btn-solid:disabled{opacity:.6;cursor:wait}
.kpis{display:grid;grid-template-columns:1.35fr repeat(4,minmax(0,1fr));gap:14px;margin-bottom:20px}
.kpi{background:var(--surface);border:1px solid var(--line);border-radius:6px;padding:15px 17px;min-width:0}
.kpi.primary{background:var(--ink);color:var(--canvas);border-color:var(--ink)}
.kpi .k{font-family:var(--mono);font-size:.64rem;color:var(--muted);margin:0 0 6px}
.kpi.primary .k{color:#c9c4ba}
.kpi .v{font-family:var(--mono);font-size:1.3rem;font-weight:600;line-height:1.2;margin:0}
.kpi.primary .v{font-size:2rem;font-family:var(--display);font-weight:500}
.kpi .s{font-size:.76rem;color:var(--muted);margin:6px 0 0}
.kpi.primary .s{color:#c9c4ba}
.cols{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:20px;align-items:start;margin-bottom:20px}
.rows{margin:0}
.row{display:flex;justify-content:space-between;gap:14px;padding:8px 0;border-bottom:1px solid var(--line);font-size:.86rem}
.row:last-child{border-bottom:0}
.row dt{color:var(--muted)}
.row dd{margin:0;font-family:var(--mono);font-size:.78rem;text-align:right;overflow-wrap:anywhere}
.badge{display:inline-block;font-family:var(--mono);font-size:.66rem;padding:3px 9px;border:1px solid var(--line);border-radius:4px;background:var(--subtle);color:var(--ink2);font-weight:600}
.badge.long{background:var(--yesbg);border-color:var(--yesline);color:var(--yes)}
.badge.short{background:var(--nobg);border-color:var(--noline);color:var(--no)}
.badge.flat{background:var(--subtle);color:var(--ink2)}
.good{color:var(--yes)}.bad{color:var(--no)}.muted{color:var(--muted);font-size:.88rem;margin:0}.mono{font-family:var(--mono);font-size:.74rem;white-space:nowrap}
.kpi.primary .good{color:#86efac}.kpi.primary .bad{color:#fca5a5}
.chart{width:100%;height:auto;display:block;margin-top:6px}.chart .grid{stroke:#e8e3d8;stroke-width:1}.chart .axis{font-family:var(--mono);font-size:11px;fill:var(--muted)}.chart .line{fill:none;stroke:var(--ink);stroke-width:2.1;stroke-linejoin:round;stroke-linecap:round}.chart .area{fill:rgba(24,24,27,.06);stroke:none}.chart .dot{fill:var(--ink);stroke:#fff;stroke-width:2}.chart .start-line{stroke:#b0a898;stroke-width:1;stroke-dasharray:4 5}.chart .start-label{font-family:var(--mono);font-size:10px;fill:var(--muted)}
.table-wrap{overflow-x:auto}table{width:100%;border-collapse:collapse;font-size:.82rem}th{font-family:var(--mono);font-size:.64rem;color:var(--muted);font-weight:500;text-align:left;padding:8px 10px 8px 0;border-bottom:1px solid var(--strong);white-space:nowrap}td{padding:8px 10px 8px 0;border-bottom:1px solid var(--line);vertical-align:top}tr:last-child td{border-bottom:0}
.trade-action{font-family:var(--mono);font-size:.66rem;font-weight:600;white-space:nowrap;padding:2px 7px;border-radius:3px;border:1px solid var(--line);background:var(--subtle)}.act-open{background:var(--yesbg);border-color:var(--yesline);color:var(--yes)}.act-close{background:var(--nobg);border-color:var(--noline);color:var(--no)}
.activity-log{list-style:none;margin:0;padding:0;border-top:1px solid var(--line);max-height:480px;overflow-y:auto}
.activity-item{display:grid;grid-template-columns:92px 112px minmax(0,1fr);gap:10px;align-items:baseline;padding:8px 2px;border-bottom:1px solid var(--line);font-size:.82rem}
.activity-item:last-child{border-bottom:0}
.act-time{font-family:var(--mono);font-size:.66rem;color:var(--muted);white-space:nowrap}
.act-tag{justify-self:start;font-family:var(--mono);font-size:.6rem;padding:2px 6px;border-radius:3px;border:1px solid var(--line);background:var(--subtle);color:var(--ink2);white-space:nowrap}
.act-tag.tag-trade,.act-tag.tag-win{background:var(--yesbg);border-color:var(--yesline);color:var(--yes);font-weight:700}
.act-tag.tag-loss,.act-tag.tag-error{background:var(--nobg);border-color:var(--noline);color:var(--no);font-weight:700}
.act-tag.tag-warn{background:var(--warnbg);border-color:var(--warnline);color:var(--warn);font-weight:700}
.act-msg{min-width:0;overflow-wrap:anywhere;color:var(--ink2)}
.activity-empty{list-style:none;padding:12px 0;color:var(--muted);font-size:.86rem}
.pro-head{display:flex;justify-content:space-between;align-items:center;gap:14px;flex-wrap:wrap;margin-bottom:18px}
.pro-head h2{font-family:var(--display);font-size:1.85rem;font-weight:500;margin:0}
.run-msg{font-family:var(--mono);font-size:.74rem;color:var(--muted);margin-top:8px}
.error-bar{background:var(--nobg);border:1px solid var(--noline);color:var(--no);padding:10px 14px;border-radius:6px;font-size:.84rem;margin-bottom:18px}
footer{margin-top:26px;padding-top:16px;border-top:1px solid var(--line);font-family:var(--mono);font-size:.66rem;color:var(--muted);display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap}
@media(max-width:980px){.kpis{grid-template-columns:repeat(2,minmax(0,1fr))}.kpi.primary{grid-column:1/-1}.simple-grid,.cols{grid-template-columns:1fr}}
@media(max-width:640px){.top-inner,.shell{padding-left:16px;padding-right:16px}.kpis{grid-template-columns:1fr 1fr;gap:10px}.activity-item{grid-template-columns:86px minmax(0,1fr);gap:3px 8px}.activity-item .act-msg{grid-column:1/-1}.simple-delta{display:block;margin:6px 0 0}.panel-note{text-align:left}}
`;
function renderDashboardHtml(state) {
  const acc = state.account;
  const stats = state.stats;
  const mkt = state.latest_market || {};
  const q = state.latest_quant || null;
  const openRows = state.open_positions || [];
  const settledRows = state.settled_positions || [];
  const activity = state.activity || [];
  const snapshots = state.snapshots || [];
  const hasOpen = openRows.length > 0;
  const activeBet = hasOpen ? openRows[0] : null;
  const statusLabel = hasOpen ? `Active bet: ${activeBet.outcome}` : "Waiting in cash";
  const statusCls = hasOpen ? String(activeBet.outcome).toLowerCase() === "up" ? "long" : "short" : "flat";
  const retCls = acc.pnl > 0 ? "good" : acc.pnl < 0 ? "bad" : "";
  const winRate = stats.total_settled > 0 ? `${(stats.wins / stats.total_settled * 100).toFixed(0)}%` : "-";
  const simpleExplain = hasOpen ? `Currently holding a $${Number(activeBet.stake_usd).toFixed(2)} simulated bet on Bitcoin going ${activeBet.outcome} (${activeBet.timeframe} market, entered at ${cents(activeBet.entry_price)}).` : mkt.active_slug ? `Watching ${mkt.active_slug}. Live Polymarket odds: Up ${cents(mkt.up_price)} / Down ${cents(mkt.down_price)}. Only enters when its fair-value estimate beats the fee and spread.` : "Waiting for the next active Polymarket Bitcoin Up/Down market check (runs every 5 minutes automatically).";
  const quantPanelHtml = q ? `<article class="panel">
      <div class="panel-head"><h2>Quant engine (Shin, Digital Option, Kelly, Fees)</h2><div class="panel-note">sections 01-19 &middot; rate ${esc((Number(q.feeRate || 0.05) * 100).toFixed(0))}% parabola</div></div>
      <div class="cols" style="margin-bottom:0">
        <dl class="rows">
          <div class="row"><dt>Shin fair Up probability (02)</dt><dd>${esc(pct(q.pMktUp, 1, false))} (z=${esc(Number(q.shinZ || 0).toFixed(3))}, sum=${esc(Number(q.overround || 1).toFixed(3))})</dd></div>
          <div class="row"><dt>Digital option fair Up (05)</dt><dd>${esc(pct(q.pDigitalUp, 1, false))}</dd></div>
          <div class="row"><dt>Log-odds blend Up (03, w=0.30)</dt><dd>${esc(pct(q.pBlendUp, 1, false))}</dd></div>
          <div class="row"><dt>Realized vs implied vol (05)</dt><dd>${esc(pct(q.realizedVol, 1, false))} vs ${q.impliedVol != null ? esc(pct(q.impliedVol, 1, false)) : "-"}</dd></div>
          <div class="row"><dt>Est. strike / time left (06)</dt><dd>${esc(usd(q.strikePrice))} / ${esc(Number(q.minsLeft || 0).toFixed(1))}m ${q.gammaDanger ? "(GAMMA GUARD)" : "(OK)"}</dd></div>
        </dl>
        <dl class="rows">
          <div class="row"><dt>Best side &amp; raw edge</dt><dd>${esc(q.bestSide || "-")} (${esc((Number(q.bestRawEdge || 0) * 100).toFixed(2))}\xA2)</dd></div>
          <div class="row"><dt>Fee + half-spread hurdle (11)</dt><dd>${esc((Number(q.bestHurdle || 0) * 100).toFixed(2))}\xA2 (fee ${esc((Number(q.bestFee || 0) * 100).toFixed(2))}\xA2)</dd></div>
          <div class="row"><dt>Quarter-Kelly stake (18)</dt><dd>${esc(pct(q.bestKelly, 2, false))} of equity (KL ${esc(Number(q.bestKl || 0).toFixed(4))})</dd></div>
          <div class="row"><dt>Dutch book gap (10)</dt><dd>${q.dutchBuyArb ? "ARB " : ""}${q.dutchBuyEdge != null ? esc((Number(q.dutchBuyEdge) * 100).toFixed(2)) + "\xA2" : "-"}</dd></div>
          <div class="row"><dt>Last quant decision</dt><dd>${esc(q.decision || "SKIP")}</dd></div>
        </dl>
      </div>
    </article>` : "";
  const errorBanner = acc.last_error ? `<div class="error-bar" role="alert"><strong>Latest check error:</strong> ${esc(acc.last_error)}</div>` : "";
  const chartHtml = renderSvgChart(snapshots, acc.starting_equity);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<meta http-equiv="refresh" content="60" />
<meta name="description" content="QuantDesk Aegis Polymarket Bitcoin Up/Down paper trading dashboard running on Cloudflare Workers. Play money only, no real orders." />
<title>QuantDesk Aegis - Polymarket BTC Paper</title>
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500;600&family=Newsreader:ital,opsz,wght@0,6..72,500;0,6..72,600;1,6..72,500&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap" rel="stylesheet" />
<style>${CSS}</style>
</head>
<body>
<header class="top"><div class="top-inner">
  <div class="brand">
    <span class="mark" aria-hidden="true">PM</span>
    <div>
      <div class="brand-name">QuantDesk <em>Polymarket BTC</em></div>
      <span class="brand-sub">Bitcoin Up/Down &middot; Cloudflare Worker (every 5 min)</span>
    </div>
  </div>
  <div class="top-actions">
    <div class="mode-switch" role="tablist" aria-label="Dashboard view">
      <button type="button" id="tab-simple" class="mode-btn" role="tab" aria-selected="true" aria-controls="view-simple" data-set-mode="simple">Simple</button>
      <button type="button" id="tab-pro" class="mode-btn" role="tab" aria-selected="false" aria-controls="view-pro" data-set-mode="pro">Pro</button>
    </div>
    <span class="pill"><span class="dot" aria-hidden="true"></span>Paper only - no real money</span>
  </div>
</div></header>

<main class="shell">
  <div class="issue">
    <span>Polymarket BTC Up/Down &middot; last check ${esc(fmtDt(acc.last_run_at))}</span>
    <span><a href="https://shubhambelbase.github.io/quantdesk-aegis/">Open Hyperliquid BTC dashboard</a></span>
  </div>
  ${errorBanner}

  <div id="view-simple" class="view-panel" data-view="simple" role="tabpanel" aria-labelledby="tab-simple">
    <section class="simple-hero" aria-label="Simple summary">
      <div class="simple-status-line">
        <span class="badge ${statusCls}">${esc(statusLabel)}</span>
        <span class="muted">Play money only &middot; auto-sized by quant rules</span>
      </div>
      <h1 class="simple-balance">${esc(usd(acc.equity))}<span class="simple-delta ${retCls}">${esc(usd(acc.pnl, 2, true))} (${esc(pct(acc.total_return))})</span></h1>
      <p class="simple-sub">Started with ${esc(usd(acc.starting_equity))}. Checks Polymarket automatically every 5 minutes and settles wins and losses automatically.</p>
    </section>

    <div class="simple-grid">
      <article class="panel">
        <div class="panel-head"><h2>What is happening right now</h2><span class="badge ${statusCls}">${esc(statusLabel)}</span></div>
        <p class="simple-note">${esc(simpleExplain)}</p>
        <div class="simple-meta">
          <span>BTC price: <strong>${esc(usd(mkt.btc_price))}</strong></span>
          <span>Up odds: <strong>${esc(cents(mkt.up_price))}</strong></span>
          <span>Down odds: <strong>${esc(cents(mkt.down_price))}</strong></span>
        </div>
      </article>
      <article class="panel">
        <div class="panel-head"><h2>At a glance</h2></div>
        <dl class="rows">
          <div class="row"><dt>Cash available</dt><dd>${esc(usd(acc.cash))}</dd></div>
          <div class="row"><dt>In active bets</dt><dd>${esc(usd(acc.open_value))}</dd></div>
          <div class="row"><dt>Completed rounds</dt><dd>${esc(stats.total_settled)} (${esc(stats.wins)}W / ${esc(stats.losses)}L)</dd></div>
          <div class="row"><dt>Win rate</dt><dd>${esc(winRate)}</dd></div>
          <div class="row"><dt>Last check</dt><dd>${esc(fmtDt(acc.last_run_at))}</dd></div>
        </dl>
      </article>
    </div>

    <article class="panel">
      <div class="panel-head"><h2>Balance over time</h2><div class="panel-note">auto-refreshes every 60s</div></div>
      ${chartHtml}
    </article>

    <article class="panel">
      <div class="panel-head"><h2>Open bets</h2></div>
      ${renderOpenTable(openRows, true)}
    </article>

    <article class="panel">
      <div class="panel-head"><h2>Finished rounds</h2></div>
      ${renderSettledTable(settledRows, true)}
    </article>

    <div class="simple-switch-hint">
      <p>Want live market slugs, full order details, manual check button, and raw bot logs?</p>
      <button type="button" class="btn-inline" data-set-mode="pro">Switch to Pro view</button>
    </div>
  </div>

  <div id="view-pro" class="view-panel" data-view="pro" role="tabpanel" aria-labelledby="tab-pro" hidden>
    <div class="pro-head">
      <div>
        <h2>Pro Telemetry &amp; Ledger</h2>
        <div class="muted">Real Polymarket Gamma + CLOB public prices &middot; Hyperliquid 15m momentum signal &middot; zero real orders</div>
      </div>
      <div>
        <button type="button" id="btn-run-now" class="btn-inline btn-solid">Run check now</button>
        <div id="run-msg" class="run-msg" aria-live="polite"></div>
      </div>
    </div>

    <section class="kpis" aria-label="Account KPIs">
      <div class="kpi primary"><p class="k">Total equity</p><p class="v">${esc(usd(acc.equity))}</p><p class="s">Cash ${esc(usd(acc.cash))} + open ${esc(usd(acc.open_value))}</p></div>
      <div class="kpi"><p class="k">Total return</p><p class="v ${retCls}">${esc(pct(acc.total_return))}</p><p class="s">${esc(usd(acc.pnl, 2, true))} vs ${esc(usd(acc.starting_equity))}</p></div>
      <div class="kpi"><p class="k">Record</p><p class="v">${esc(stats.wins)}W / ${esc(stats.losses)}L</p><p class="s">Win rate ${esc(winRate)} &middot; realized ${esc(usd(stats.realized_pnl, 2, true))}</p></div>
      <div class="kpi"><p class="k">BTC spot (HL)</p><p class="v">${esc(usd(mkt.btc_price))}</p><p class="s">${esc(fmtDt(mkt.ts))}</p></div>
      <div class="kpi"><p class="k">Active odds</p><p class="v">${esc(cents(mkt.up_price))} / ${esc(cents(mkt.down_price))}</p><p class="s">${esc(mkt.active_slug || "no active slug")}</p></div>
    </section>

    <article class="panel">
      <div class="panel-head"><h2>Equity curve</h2><div class="panel-note">${snapshots.length} snapshots stored</div></div>
      ${chartHtml}
    </article>

    ${quantPanelHtml}

    <article class="panel">
      <div class="panel-head"><h2>Open positions (${openRows.length})</h2><div class="panel-note">quarter-Kelly &middot; max 10%/round &middot; 20% BTC cap</div></div>
      ${renderOpenTable(openRows, false)}
    </article>

    <article class="panel">
      <div class="panel-head"><h2>Settled rounds (${settledRows.length} shown)</h2><div class="panel-note">auto-settled via Gamma outcomePrices</div></div>
      ${renderSettledTable(settledRows, false)}
    </article>

    <article class="panel">
      <div class="panel-head"><h2>Activity log</h2><div class="panel-note">newest first &middot; ${activity.length} entries &middot; <a href="/api/status">JSON API</a></div></div>
      <ol class="activity-log">${renderActivity(activity)}</ol>
    </article>
  </div>

  <footer>
    <span>QuantDesk Aegis &middot; Polymarket BTC Up/Down paper simulation only</span>
    <span>No wallet, no private keys, no real orders &middot; Cloudflare Workers + D1</span>
  </footer>
</main>

<script>
(function(){
  var KEY="qd_pm_mode";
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

  var runBtn=document.getElementById("btn-run-now");
  var runMsg=document.getElementById("run-msg");
  if(runBtn){
    runBtn.addEventListener("click",function(){
      runBtn.disabled=true;
      runMsg.textContent="Checking Polymarket...";
      fetch("/api/run",{method:"POST"}).then(function(r){return r.json();}).then(function(d){
        runMsg.textContent=d.ok?(d.note||"Check complete. Reloading..."):("Error: "+(d.error||"failed"));
        if(d.ok){setTimeout(function(){location.reload();},800);}
      }).catch(function(err){
        runMsg.textContent="Request failed: "+err.message;
      }).finally(function(){runBtn.disabled=false;});
    });
  }
})();
<\/script>
</body>
</html>`;
}
__name(renderDashboardHtml, "renderDashboardHtml");

// src/quant.js
var TAKER_FEE_RATE_BTC_SHORT = 0.05;
var TAKER_FEE_RATE_OTHER = 0.01;
var DEFAULT_BLEND_WEIGHT = 0.3;
var KELLY_MULTIPLIER = 0.25;
var MAX_SINGLE_BET_FRAC = 0.1;
var MAX_CORRELATED_OPEN_FRAC = 0.2;
var MIN_BET_USD = 1;
function clipProb(p, lo = 0.01, hi = 0.99) {
  if (!Number.isFinite(p)) return 0.5;
  return Math.max(lo, Math.min(hi, p));
}
__name(clipProb, "clipProb");
function logOdds(p) {
  const c = clipProb(p, 0.01, 0.99);
  return Math.log(c / (1 - c));
}
__name(logOdds, "logOdds");
function fromLogOdds(l) {
  if (!Number.isFinite(l)) return 0.5;
  const clamped = Math.max(-20, Math.min(20, l));
  return 1 / (1 + Math.exp(-clamped));
}
__name(fromLogOdds, "fromLogOdds");
function normCdf(x) {
  if (!Number.isFinite(x)) return 0.5;
  const sign = x < 0 ? -1 : 1;
  const a = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * a);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-a * a);
  return 0.5 * (1 + sign * y);
}
__name(normCdf, "normCdf");
function normInv(p) {
  const x = clipProb(p, 1e-6, 1 - 1e-6);
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const plow = 0.02425;
  const phigh = 1 - plow;
  if (x < plow) {
    const q2 = Math.sqrt(-2 * Math.log(x));
    return (((((c[0] * q2 + c[1]) * q2 + c[2]) * q2 + c[3]) * q2 + c[4]) * q2 + c[5]) / ((((d[0] * q2 + d[1]) * q2 + d[2]) * q2 + d[3]) * q2 + 1);
  }
  if (x > phigh) {
    const q2 = Math.sqrt(-2 * Math.log(1 - x));
    return -(((((c[0] * q2 + c[1]) * q2 + c[2]) * q2 + c[3]) * q2 + c[4]) * q2 + c[5]) / ((((d[0] * q2 + d[1]) * q2 + d[2]) * q2 + d[3]) * q2 + 1);
  }
  const q = x - 0.5;
  const r = q * q;
  return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}
__name(normInv, "normInv");
function shinProbabilities(rawPrices) {
  const pis = rawPrices.map((v) => Math.max(1e-6, Number(v) || 0));
  const beta = pis.reduce((s, v) => s + v, 0);
  if (beta <= 0) return pis.map(() => 1 / Math.max(1, pis.length));
  if (beta <= 1.0001) {
    return { probs: pis.map((v) => v / beta), z: 0, overround: beta };
  }
  function sumForZ(z2) {
    const denom2 = 2 * (1 - z2);
    let total = 0;
    for (const pi of pis) {
      total += (Math.sqrt(z2 * z2 + 4 * (1 - z2) * pi * pi / beta) - z2) / denom2;
    }
    return total;
  }
  __name(sumForZ, "sumForZ");
  let lo = 0;
  let hi = 0.99;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (sumForZ(mid) > 1) lo = mid;
    else hi = mid;
  }
  const z = (lo + hi) / 2;
  const denom = 2 * (1 - z);
  const probs = pis.map((pi) => (Math.sqrt(z * z + 4 * (1 - z) * pi * pi / beta) - z) / denom);
  const norm = probs.reduce((s, v) => s + v, 0) || 1;
  return { probs: probs.map((v) => v / norm), z, overround: beta };
}
__name(shinProbabilities, "shinProbabilities");
function blendLogOdds(pModel, pMarket, weight = DEFAULT_BLEND_WEIGHT) {
  const w = Math.max(0, Math.min(1, weight));
  return fromLogOdds(w * logOdds(pModel) + (1 - w) * logOdds(pMarket));
}
__name(blendLogOdds, "blendLogOdds");
function digitalOptionFairPrice(spot, strike, annualVol, yearsToExpiry) {
  if (!(spot > 0) || !(strike > 0)) return 0.5;
  if (!(yearsToExpiry > 0)) return spot >= strike ? 0.99 : 0.01;
  const sigma = Math.max(0.05, Number(annualVol) || 0.5);
  const denom = sigma * Math.sqrt(yearsToExpiry);
  const d2 = Math.log(spot / strike) / denom;
  return clipProb(normCdf(d2), 0.01, 0.99);
}
__name(digitalOptionFairPrice, "digitalOptionFairPrice");
function impliedDigitalVol(spot, strike, marketProb, yearsToExpiry) {
  if (!(spot > 0) || !(strike > 0) || !(yearsToExpiry > 0)) return null;
  const logRatio = Math.log(spot / strike);
  if (Math.abs(logRatio) < 1e-6) return null;
  const z = normInv(clipProb(marketProb, 0.02, 0.98));
  if (Math.abs(z) < 1e-4) return null;
  const sigma = logRatio / (Math.sqrt(yearsToExpiry) * z);
  if (!Number.isFinite(sigma) || sigma <= 0.02 || sigma > 5) return null;
  return sigma;
}
__name(impliedDigitalVol, "impliedDigitalVol");
function takerFeeRateForTimeframe(timeframe) {
  const tf = String(timeframe || "").toLowerCase();
  return tf === "5m" || tf === "15m" ? TAKER_FEE_RATE_BTC_SHORT : TAKER_FEE_RATE_OTHER;
}
__name(takerFeeRateForTimeframe, "takerFeeRateForTimeframe");
function takerFeePerShare(price, rate = TAKER_FEE_RATE_BTC_SHORT) {
  const p = clipProb(price, 0.01, 0.99);
  return rate * p * (1 - p);
}
__name(takerFeePerShare, "takerFeePerShare");
function checkDutchBook(askUp, askDown, bidUp, bidDown, rate = TAKER_FEE_RATE_BTC_SHORT) {
  const buyEdge = askUp != null && askDown != null ? 1 - (askUp + askDown + takerFeePerShare(askUp, rate) + takerFeePerShare(askDown, rate)) : null;
  const sellEdge = bidUp != null && bidDown != null ? bidUp + bidDown - 1 - (takerFeePerShare(bidUp, rate) + takerFeePerShare(bidDown, rate)) : null;
  return {
    buyArb: buyEdge != null && buyEdge > 0,
    buyEdge,
    sellArb: sellEdge != null && sellEdge > 0,
    sellEdge
  };
}
__name(checkDutchBook, "checkDutchBook");
function kellyAndKl(probWin, effectiveCost) {
  const p = clipProb(probWin, 1e-3, 0.999);
  const c = clipProb(effectiveCost, 0.01, 0.99);
  if (p <= c) {
    return { fullKelly: 0, quarterKelly: 0, klGrowth: 0 };
  }
  const fullKelly = (p - c) / (1 - c);
  const quarterKelly = Math.max(0, Math.min(MAX_SINGLE_BET_FRAC, fullKelly * KELLY_MULTIPLIER));
  const klGrowth = p * Math.log(p / c) + (1 - p) * Math.log((1 - p) / (1 - c));
  return { fullKelly, quarterKelly, klGrowth: Math.max(0, klGrowth) };
}
__name(kellyAndKl, "kellyAndKl");
function evaluateUpDownTrade({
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
  momentumBias = 0
  // optional small log-odds tilt from trend, bounded
}) {
  const feeRate = takerFeeRateForTimeframe(timeframe);
  const yearsLeft = Math.max(0, minsLeft) / (365.25 * 24 * 60);
  const rawAskUp = upAsk ?? upMid ?? 0.5;
  const rawAskDown = downAsk ?? downMid ?? 0.5;
  const shin = shinProbabilities([rawAskUp, rawAskDown]);
  const pMktUp = shin.probs[0];
  const pMktDown = shin.probs[1];
  const dutch = checkDutchBook(upAsk, downAsk, upBid, downBid, feeRate);
  const pDigitalUp = digitalOptionFairPrice(spot, strike, realizedVol, yearsLeft);
  const modelTilt = Math.max(-0.12, Math.min(0.12, momentumBias));
  const pModelUp = fromLogOdds(logOdds(pDigitalUp) + modelTilt);
  const pModelDown = 1 - pModelUp;
  const pBlendUp = blendLogOdds(pModelUp, pMktUp, DEFAULT_BLEND_WEIGHT);
  const pBlendDown = 1 - pBlendUp;
  const impliedVol = impliedDigitalVol(spot, strike, pMktUp, yearsLeft);
  const distFromStrikePct = strike > 0 ? Math.abs(spot - strike) / strike : 0;
  const gammaDanger = minsLeft <= 2.5 || minsLeft <= 4 && distFromStrikePct < 1e-3;
  const spreadUp = upAsk != null && upBid != null ? Math.max(0, upAsk - upBid) : 0.02;
  const spreadDown = downAsk != null && downBid != null ? Math.max(0, downAsk - downBid) : 0.02;
  const evalSide = /* @__PURE__ */ __name((outcome, pFinal, ask, spread) => {
    const entryAsk = ask != null ? clipProb(ask, 0.01, 0.99) : null;
    if (entryAsk == null) return { outcome, viable: false, skipReason: "missing ask" };
    const fee = takerFeePerShare(entryAsk, feeRate);
    const hurdle = fee + 0.5 * spread;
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
      viable: beatsHurdle && inPriceBand && sizing.quarterKelly > 0
    };
  }, "evalSide");
  const upEval = evalSide("Up", pBlendUp, upAsk ?? upMid, spreadUp);
  const downEval = evalSide("Down", pBlendDown, downAsk ?? downMid, spreadDown);
  const candidates = [upEval, downEval].filter((c) => c.viable);
  candidates.sort((a, b) => b.klGrowth - a.klGrowth);
  const best = candidates[0] || (upEval.netEdge >= downEval.netEdge ? upEval : downEval);
  const maxOpenAllowed = Math.max(0, equity * MAX_CORRELATED_OPEN_FRAC - openExposure);
  const rawStake = best.viable ? equity * best.quarterKelly : 0;
  const stakeUsd = Math.min(rawStake, maxOpenAllowed, cash);
  let decision = "SKIP";
  let skipReason = "";
  if (gammaDanger) {
    skipReason = `Near close/strike gamma zone (${minsLeft.toFixed(1)}m left, ${(distFromStrikePct * 100).toFixed(2)}% from strike).`;
  } else if (!candidates.length) {
    if (!best.inPriceBand) {
      skipReason = `Best side (${best.outcome} at ${(best.entryAsk * 100).toFixed(1)}\xA2) is outside the 15\xA2-85\xA2 safe price band.`;
    } else {
      skipReason = `Best edge (${(best.rawEdge * 100).toFixed(1)}\xA2 on ${best.outcome}) does not beat fee + half-spread hurdle (${(best.hurdle * 100).toFixed(1)}\xA2).`;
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
    downEval
  };
}
__name(evaluateUpDownTrade, "evaluateUpDownTrade");

// src/index.js
var GAMMA_BASE = "https://gamma-api.polymarket.com";
var CLOB_BASE = "https://clob.polymarket.com";
var HL_INFO_URL = "https://api.hyperliquid.xyz/info";
var STARTING_EQUITY = 100;
var STAKE_USD = 5;
var MAX_ACTIVITY_ROWS = 400;
var MAX_SNAPSHOT_ROWS = 1e3;
var MIN_MINUTES_TO_CLOSE = 2;
function isoNow() {
  return (/* @__PURE__ */ new Date()).toISOString();
}
__name(isoNow, "isoNow");
function safeJsonParse(raw, fallback = null) {
  if (raw == null) return fallback;
  if (typeof raw !== "string") return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}
__name(safeJsonParse, "safeJsonParse");
function toNum(v, fallback = null) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}
__name(toNum, "toNum");
async function fetchJson(url, opts = {}, timeoutMs = 1e4) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...opts,
      signal: ctrl.signal,
      headers: {
        "user-agent": "quantdesk-aegis-polymarket-paper/1.0",
        accept: "application/json",
        ...opts.headers || {}
      }
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} from ${new URL(url).hostname}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}
__name(fetchJson, "fetchJson");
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
    )`)
  ]);
  const alters = [
    "ALTER TABLE positions ADD COLUMN fee_usd REAL DEFAULT 0",
    "ALTER TABLE positions ADD COLUMN edge_raw REAL",
    "ALTER TABLE positions ADD COLUMN kl_growth REAL",
    "ALTER TABLE positions ADD COLUMN p_blend REAL",
    "ALTER TABLE positions ADD COLUMN strike_price REAL",
    "ALTER TABLE snapshots ADD COLUMN quant_json TEXT"
  ];
  for (const sql of alters) {
    try {
      await db.prepare(sql).run();
    } catch {
    }
  }
}
__name(ensureSchema, "ensureSchema");
async function getOrInitAccount(db) {
  await ensureSchema(db);
  let row = await db.prepare("SELECT * FROM account WHERE id = 1").first();
  if (!row) {
    const now = isoNow();
    await db.prepare(
      "INSERT OR IGNORE INTO account (id, starting_equity, cash, stake_usd, paused, created_at, updated_at) VALUES (1, ?, ?, ?, 0, ?, ?)"
    ).bind(STARTING_EQUITY, STARTING_EQUITY, STAKE_USD, now, now).run();
    row = await db.prepare("SELECT * FROM account WHERE id = 1").first();
  }
  return row;
}
__name(getOrInitAccount, "getOrInitAccount");
async function logActivity(db, level, event, message) {
  try {
    await db.prepare("INSERT INTO activity (ts, level, event, message) VALUES (?, ?, ?, ?)").bind(isoNow(), level, event, String(message).slice(0, 600)).run();
    await db.prepare(
      "DELETE FROM activity WHERE id NOT IN (SELECT id FROM activity ORDER BY id DESC LIMIT ?)"
    ).bind(MAX_ACTIVITY_ROWS).run();
  } catch {
  }
}
__name(logActivity, "logActivity");
function classifyTimeframe(slug, title) {
  const s = `${slug || ""} ${title || ""}`.toLowerCase();
  if (s.includes("-15m-") || s.includes("15 minute") || s.includes("15m")) return "15m";
  if (s.includes("-5m-") || s.includes("5 minute") || s.includes("5m")) return "5m";
  if (s.includes("-1h-") || s.includes("hourly") || s.includes("1 hour")) return "1h";
  if (s.includes("up or down") || s.includes("updown")) return "daily";
  return "other";
}
__name(classifyTimeframe, "classifyTimeframe");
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
      downPriceGamma: toNum(prices?.[downIdx])
    };
  }
  return null;
}
__name(parseBinaryUpDownMarket, "parseBinaryUpDownMarket");
async function discoverActiveBtcMarket() {
  const nowSec = Math.floor(Date.now() / 1e3);
  const nowMs = Date.now();
  const candidates = [];
  const seen = /* @__PURE__ */ new Set();
  const bucket15 = Math.floor(nowSec / 900) * 900;
  const slugChecks = [
    `btc-updown-15m-${bucket15}`,
    `btc-updown-15m-${bucket15 + 900}`,
    `btc-updown-5m-${Math.floor(nowSec / 300) * 300}`,
    `btc-updown-5m-${Math.floor(nowSec / 300) * 300 + 300}`
  ];
  const directResults = await Promise.allSettled(
    slugChecks.map(
      (slug) => fetchJson(`${GAMMA_BASE}/events?slug=${encodeURIComponent(slug)}`, {}, 6e3)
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
  try {
    const events = await fetchJson(
      `${GAMMA_BASE}/events?active=true&closed=false&limit=100`,
      {},
      8e3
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
  }
  const eligible = candidates.filter((c) => {
    if (!c.upToken || !c.downToken) return false;
    if (c.endMs != null) {
      const minsLeft = (c.endMs - nowMs) / 6e4;
      if (minsLeft < MIN_MINUTES_TO_CLOSE) return false;
    }
    return true;
  });
  const rank = { "15m": 1, "1h": 2, daily: 3, "5m": 4, other: 5 };
  eligible.sort((a, b) => {
    const ra = rank[a.timeframe] || 9;
    const rb = rank[b.timeframe] || 9;
    if (ra !== rb) return ra - rb;
    return (a.endMs || Infinity) - (b.endMs || Infinity);
  });
  return eligible[0] || null;
}
__name(discoverActiveBtcMarket, "discoverActiveBtcMarket");
async function fetchTokenQuote(tokenId, fallbackPrice = null) {
  if (!tokenId) return { bid: null, ask: null, mid: fallbackPrice };
  try {
    const book = await fetchJson(
      `${CLOB_BASE}/book?token_id=${encodeURIComponent(tokenId)}`,
      {},
      6e3
    );
    const bids = Array.isArray(book?.bids) ? book.bids.map((b) => toNum(b?.price)).filter((n) => n != null) : [];
    const asks = Array.isArray(book?.asks) ? book.asks.map((a) => toNum(a?.price)).filter((n) => n != null) : [];
    const bid = bids.length ? Math.max(...bids) : null;
    const ask = asks.length ? Math.min(...asks) : null;
    let mid = bid != null && ask != null ? (bid + ask) / 2 : ask ?? bid;
    if (mid == null) {
      const mp = await fetchJson(
        `${CLOB_BASE}/midpoint?token_id=${encodeURIComponent(tokenId)}`,
        {},
        5e3
      );
      mid = toNum(mp?.mid, fallbackPrice);
    }
    return { bid, ask, mid };
  } catch {
    return { bid: null, ask: null, mid: fallbackPrice };
  }
}
__name(fetchTokenQuote, "fetchTokenQuote");
function ema(values, period) {
  if (!values.length) return null;
  const k = 2 / (period + 1);
  let out = values[0];
  for (let i = 1; i < values.length; i++) {
    out = values[i] * k + out * (1 - k);
  }
  return out;
}
__name(ema, "ema");
function timeframeWindowMs(tf) {
  if (tf === "5m") return 5 * 60 * 1e3;
  if (tf === "15m") return 15 * 60 * 1e3;
  if (tf === "1h") return 60 * 60 * 1e3;
  return 24 * 60 * 60 * 1e3;
}
__name(timeframeWindowMs, "timeframeWindowMs");
async function fetchBtcMarketState(activeMarket = null) {
  const now = Date.now();
  const startTime = now - 24 * 3600 * 1e3;
  const candles = await fetchJson(
    HL_INFO_URL,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        type: "candleSnapshot",
        req: { coin: "BTC", interval: "15m", startTime, endTime: now }
      })
    },
    8e3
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
      reason: "Not enough recent BTC candles to evaluate option fair value."
    };
  }
  const completed = candles.slice(0, -1);
  const closes = completed.map((c) => toNum(c?.c)).filter((n) => n != null);
  const latestCandle = candles[candles.length - 1];
  const livePrice = toNum(latestCandle?.c, closes[closes.length - 1]);
  const logRets = [];
  for (let i = 1; i < closes.length; i++) {
    if (closes[i - 1] > 0 && closes[i] > 0) {
      logRets.push(Math.log(closes[i] / closes[i - 1]));
    }
  }
  const meanRet = logRets.reduce((s, v) => s + v, 0) / Math.max(1, logRets.length);
  const varRet = logRets.reduce((s, v) => s + (v - meanRet) * (v - meanRet), 0) / Math.max(1, logRets.length - 1);
  const barsPerYear = 365.25 * 96;
  const rawVol = Math.sqrt(Math.max(0, varRet) * barsPerYear);
  const realizedVol = Math.max(0.15, Math.min(2, rawVol || 0.5));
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
  const spreadPct = emaFast && emaSlow ? (emaFast - emaSlow) / emaSlow * 100 : 0;
  const momentumBias = Math.max(-0.1, Math.min(0.1, spreadPct * 0.25));
  return {
    btcPrice: livePrice,
    strikePrice,
    realizedVol,
    momentumBias,
    direction: spreadPct >= 0.08 ? "Up" : spreadPct <= -0.08 ? "Down" : "SKIP",
    spreadPct,
    emaFast,
    emaSlow,
    reason: `Realized vol ${(realizedVol * 100).toFixed(1)}%/yr, spot $${livePrice?.toLocaleString("en-US") || "-"} vs est. strike $${strikePrice?.toLocaleString("en-US") || "-"}.`
  };
}
__name(fetchBtcMarketState, "fetchBtcMarketState");
async function settleOpenPositions(db, account) {
  const { results: openRows } = await db.prepare("SELECT * FROM positions WHERE status = 'OPEN'").all();
  let cash = Number(account.cash);
  let settledCount = 0;
  for (const pos of openRows || []) {
    try {
      const events = await fetchJson(
        `${GAMMA_BASE}/events?slug=${encodeURIComponent(pos.market_slug)}`,
        {},
        7e3
      );
      let market = null;
      if (Array.isArray(events) && events.length) {
        market = events[0]?.markets?.[0] || null;
      }
      if (!market) {
        const ms = await fetchJson(
          `${GAMMA_BASE}/markets?slug=${encodeURIComponent(pos.market_slug)}`,
          {},
          7e3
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
      const exitPrice = won ? 1 : 0;
      const payout = won ? Number(pos.shares) * 1 : 0;
      const pnl = payout - Number(pos.stake_usd);
      cash = Math.max(0, cash + payout);
      const now = isoNow();
      await db.prepare(
        `UPDATE positions
           SET status = 'SETTLED', exit_price = ?, payout_usd = ?, pnl_usd = ?,
               winning_outcome = ?, settled_at = ?
           WHERE id = ?`
      ).bind(exitPrice, payout, pnl, winningOutcome, now, pos.id).run();
      await logActivity(
        db,
        won ? "win" : "loss",
        won ? "settled_win" : "settled_loss",
        `${won ? "WIN" : "LOSS"} on ${pos.market_slug}: bet ${pos.outcome}, resolved ${winningOutcome}. Payout $${payout.toFixed(2)} (P&L ${pnl >= 0 ? "+" : ""}$${pnl.toFixed(2)}).`
      );
      settledCount += 1;
    } catch {
    }
  }
  if (settledCount > 0) {
    await db.prepare("UPDATE account SET cash = ?, updated_at = ? WHERE id = 1").bind(cash, isoNow()).run();
    account.cash = cash;
  }
  return settledCount;
}
__name(settleOpenPositions, "settleOpenPositions");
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
        fetchTokenQuote(activeMarket.downToken, activeMarket.downPriceGamma)
      ]);
    }
    const openAggBefore = await db.prepare("SELECT COALESCE(SUM(stake_usd), 0) AS open_cost FROM positions WHERE status = 'OPEN'").first();
    const openExposure = Number(openAggBefore?.open_cost || 0);
    const equityBefore = Number(account.cash) + openExposure;
    let action = "no_trade";
    let note = "";
    if (!activeMarket) {
      note = "No active BTC Up/Down market found right now.";
      await logActivity(db, "info", "market_check", note);
    } else {
      const minsLeft = activeMarket.endMs != null ? Math.max(0, (activeMarket.endMs - Date.now()) / 6e4) : 15;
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
        momentumBias: btc.momentumBias || 0
      });
      if (quant.dutch?.buyArb) {
        await logActivity(
          db,
          "warn",
          "dutch_arb",
          `Dutch book gap spotted on ${activeMarket.slug}: fee-adjusted buy edge +${(quant.dutch.buyEdge * 100).toFixed(2)}\xA2.`
        );
      }
      const existing = await db.prepare("SELECT id, outcome, status FROM positions WHERE market_slug = ?").bind(activeMarket.slug).first();
      const upTxt = upQuote.mid != null ? `${(upQuote.mid * 100).toFixed(0)}\xA2` : "-";
      const downTxt = downQuote.mid != null ? `${(downQuote.mid * 100).toFixed(0)}\xA2` : "-";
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
        const reason = `Quant edge +${(chosen.rawEdge * 100).toFixed(1)}\xA2 > hurdle ${(chosen.hurdle * 100).toFixed(1)}\xA2 (fee ${(feePerShare * 100).toFixed(2)}\xA2 + half-spread). Blend ${(chosen.pFinal * 100).toFixed(1)}% vs ask ${(entryAsk * 100).toFixed(1)}\xA2. Quarter-Kelly $${stake.toFixed(2)}, KL ${chosen.klGrowth.toFixed(4)}.`;
        await db.batch([
          db.prepare(
            `INSERT INTO positions
               (market_slug, condition_id, question, timeframe, token_id, outcome, entry_price, shares, stake_usd, fee_usd, edge_raw, kl_growth, p_blend, strike_price, entry_time, end_time, status, btc_price_entry, reason)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', ?, ?)`
          ).bind(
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
          db.prepare("UPDATE account SET cash = ?, updated_at = ? WHERE id = 1").bind(newCash, now)
        ]);
        account.cash = newCash;
        action = "opened";
        note = `Paper bet (quant): ${chosen.outcome.toUpperCase()} $${stake.toFixed(2)} on ${activeMarket.slug} at ${(entryAsk * 100).toFixed(1)}\xA2 (${shares.toFixed(2)} shares, fee $${feeUsd.toFixed(3)}). ${reason}`;
        await logActivity(db, "trade", "open_bet", note);
      }
    }
    const openAgg = await db.prepare("SELECT COALESCE(SUM(stake_usd), 0) AS open_cost FROM positions WHERE status = 'OPEN'").first();
    const openValue = Number(openAgg?.open_cost || 0);
    const equity = Number(account.cash) + openValue;
    const quantSummary = quant ? {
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
      skipReason: quant.skipReason || ""
    } : null;
    await db.prepare(
      `INSERT INTO snapshots (ts, equity, cash, open_value, btc_price, active_slug, up_price, down_price, quant_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      now,
      equity,
      Number(account.cash),
      openValue,
      btc.btcPrice,
      activeMarket ? activeMarket.slug : null,
      upQuote.mid,
      downQuote.mid,
      quantSummary ? JSON.stringify(quantSummary) : null
    ).run();
    await db.prepare(
      "DELETE FROM snapshots WHERE id NOT IN (SELECT id FROM snapshots ORDER BY id DESC LIMIT ?)"
    ).bind(MAX_SNAPSHOT_ROWS).run();
    await db.prepare("UPDATE account SET last_run_at = ?, last_error = NULL, updated_at = ? WHERE id = 1").bind(now, now).run();
    return {
      ok: true,
      action,
      note,
      equity,
      cash: Number(account.cash),
      openValue,
      btc,
      quant: quantSummary,
      activeMarket: activeMarket ? { ...activeMarket, upQuote, downQuote } : null
    };
  } catch (err) {
    const msg = `${err?.name || "Error"}: ${err?.message || String(err)}`;
    await db.prepare("UPDATE account SET last_run_at = ?, last_error = ?, updated_at = ? WHERE id = 1").bind(now, msg, now).run();
    await logActivity(db, "error", "cycle_error", msg);
    return { ok: false, error: msg };
  }
}
__name(runPaperCycle, "runPaperCycle");
async function loadDashboardState(db) {
  const account = await getOrInitAccount(db);
  const [openRes, settledRes, snapRes, actRes, statsRes] = await Promise.all([
    db.prepare("SELECT * FROM positions WHERE status = 'OPEN' ORDER BY id DESC LIMIT 20").all(),
    db.prepare("SELECT * FROM positions WHERE status = 'SETTLED' ORDER BY settled_at DESC LIMIT 40").all(),
    db.prepare("SELECT * FROM snapshots ORDER BY id DESC LIMIT 240").all(),
    db.prepare("SELECT * FROM activity ORDER BY id DESC LIMIT 100").all(),
    db.prepare(
      `SELECT
           COUNT(*) AS total_settled,
           SUM(CASE WHEN pnl_usd > 0 THEN 1 ELSE 0 END) AS wins,
           SUM(CASE WHEN pnl_usd <= 0 THEN 1 ELSE 0 END) AS losses,
           COALESCE(SUM(pnl_usd), 0) AS realized_pnl
         FROM positions WHERE status = 'SETTLED'`
    ).first()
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
      total_return: Number(account.starting_equity) > 0 ? (equity - Number(account.starting_equity)) / Number(account.starting_equity) : 0,
      stake_usd: Number(account.stake_usd),
      paused: Boolean(account.paused),
      created_at: account.created_at,
      updated_at: account.updated_at,
      last_run_at: account.last_run_at,
      last_error: account.last_error
    },
    stats: {
      open_count: openPositions.length,
      total_settled: Number(statsRes?.total_settled || 0),
      wins: Number(statsRes?.wins || 0),
      losses: Number(statsRes?.losses || 0),
      realized_pnl: Number(statsRes?.realized_pnl || 0)
    },
    latest_market: latestSnap ? {
      ts: latestSnap.ts,
      btc_price: latestSnap.btc_price,
      active_slug: latestSnap.active_slug,
      up_price: latestSnap.up_price,
      down_price: latestSnap.down_price
    } : null,
    latest_quant: latestSnap?.quant_json ? safeJsonParse(latestSnap.quant_json, null) : null,
    open_positions: openPositions,
    settled_positions: settledPositions,
    snapshots,
    activity
  };
}
__name(loadDashboardState, "loadDashboardState");
var index_default = {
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
        now: isoNow()
      });
    }
    if (path === "/api/status") {
      try {
        const state = await loadDashboardState(env.DB);
        return Response.json(state, {
          headers: { "cache-control": "no-store" }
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
        headers: { "cache-control": "no-store" }
      });
    }
    if (path === "/" || path === "/index.html") {
      try {
        const state = await loadDashboardState(env.DB);
        const html = renderDashboardHtml(state);
        return new Response(html, {
          headers: {
            "content-type": "text/html; charset=utf-8",
            "cache-control": "no-store"
          }
        });
      } catch (err) {
        return new Response(
          `<!DOCTYPE html><html><body style="font-family:sans-serif;padding:24px"><h1>QuantDesk Polymarket Paper Trader</h1><p>Error loading dashboard: ${String(err?.message || err)}</p></body></html>`,
          { status: 500, headers: { "content-type": "text/html; charset=utf-8" } }
        );
      }
    }
    return new Response("Not found", { status: 404 });
  }
};
export {
  index_default as default
};
//# sourceMappingURL=index.js.map
