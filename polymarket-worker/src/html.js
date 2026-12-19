/**
 * Self-contained HTML renderer for the QuantDesk Aegis Polymarket BTC Up/Down
 * paper-trading dashboard (Simple default + Pro view toggle).
 */

function esc(v) {
  return String(v ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function num(v, fallback = null) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function usd(v, digits = 2, sign = false) {
  const n = num(v);
  if (n == null) return "-";
  const body = Math.abs(n).toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  if (n < 0) return `-$${body}`;
  return sign ? `+$${body}` : `$${body}`;
}

function pct(v, digits = 1, sign = true) {
  const n = num(v);
  if (n == null) return "-";
  const p = sign && n > 0 ? "+" : "";
  return `${p}${(n * 100).toFixed(digits)}%`;
}

function cents(v) {
  const n = num(v);
  if (n == null) return "-";
  return `${(n * 100).toFixed(1)}¢`;
}

function fmtDt(iso) {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "-";
  return d.toISOString().replace("T", " ").slice(0, 16) + " UTC";
}

function fmtTime(iso) {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "-";
  return d.toISOString().slice(11, 19) + " UTC";
}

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
  const x = (t) => (t1 === t0 ? L + (W - L - R) / 2 : L + ((t - t0) / span) * (W - L - R));
  const y = (v) => T + ((hi - v) / (hi - lo)) * (H - T - B);

  const parts = [
    `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Polymarket paper account balance over time" preserveAspectRatio="xMidYMid meet">`,
  ];
  for (let i = 0; i < 5; i++) {
    const v = lo + ((hi - lo) * i) / 4;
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
    const line = coords
      .map(([cx, cy], i) => `${i === 0 ? "M" : "L"}${cx.toFixed(1)},${cy.toFixed(1)}`)
      .join(" ");
    const area = `${line} L${coords[coords.length - 1][0].toFixed(1)},${H - B} L${coords[0][0].toFixed(1)},${H - B} Z`;
    parts.push(`<path d="${area}" class="area"/>`);
    parts.push(`<path d="${line}" class="line"/>`);
  }
  const [lx, ly] = coords[coords.length - 1];
  parts.push(`<circle cx="${lx.toFixed(1)}" cy="${ly.toFixed(1)}" r="4.2" class="dot"/>`);
  for (const [frac, anchor] of [
    [0, "start"],
    [0.5, "middle"],
    [1, "end"],
  ]) {
    const d = new Date(t0 + span * frac);
    const label = d.toISOString().slice(11, 16) + " UTC";
    parts.push(`<text x="${(L + (W - L - R) * frac).toFixed(1)}" y="${H - 9}" text-anchor="${anchor}" class="axis">${esc(label)}</text>`);
  }
  parts.push("</svg>");
  return parts.join("");
}

function renderOpenTable(rows, simple = false) {
  if (!rows.length) {
    return simple
      ? '<p class="muted">No open bets right now. Waiting for the next clear Bitcoin Up/Down setup.</p>'
      : '<p class="muted">No open paper positions.</p>';
  }
  if (simple) {
    const body = rows
      .map((r) => {
        const isUp = String(r.outcome).toLowerCase() === "up";
        const cls = isUp ? "act-open" : "act-close";
        return `<tr>
          <td><span class="trade-action ${cls}">${esc(r.outcome)}</span></td>
          <td>${esc(r.timeframe)}</td>
          <td class="mono">${esc(usd(r.stake_usd))}</td>
          <td class="mono">${esc(cents(r.entry_price))}</td>
          <td class="mono">${esc(fmtDt(r.end_time))}</td>
        </tr>`;
      })
      .join("");
    return `<div class="table-wrap"><table><thead><tr><th>Bet</th><th>Window</th><th>Amount</th><th>Entry odds</th><th>Closes</th></tr></thead><tbody>${body}</tbody></table></div>`;
  }
  const body = rows
    .map((r) => {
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
    })
    .join("");
  return `<div class="table-wrap"><table><thead><tr><th>Market</th><th>Side</th><th>Stake</th><th>Entry</th><th>Shares</th><th>BTC entry</th><th>Ends</th></tr></thead><tbody>${body}</tbody></table></div>`;
}

function renderSettledTable(rows, simple = false) {
  if (!rows.length) {
    return '<p class="muted">No completed rounds yet. Results appear automatically once a market resolves.</p>';
  }
  if (simple) {
    const body = rows
      .slice(0, 12)
      .map((r) => {
        const won = Number(r.pnl_usd || 0) > 0;
        const cls = won ? "act-open" : "act-close";
        const pnlCls = won ? "good" : "bad";
        return `<tr>
          <td class="mono">${esc(fmtDt(r.settled_at))}</td>
          <td><span class="trade-action ${cls}">${won ? "Won" : "Lost"}</span></td>
          <td>Bet ${esc(r.outcome)} (was ${esc(r.winning_outcome || "-")})</td>
          <td class="mono">${esc(usd(r.stake_usd))}</td>
          <td class="mono ${pnlCls}">${esc(usd(r.pnl_usd, 2, true))}</td>
          <td class="mono">${esc(usd(r.payout_usd))}</td>
        </tr>`;
      })
      .join("");
    return `<div class="table-wrap"><table><thead><tr><th>When</th><th>Result</th><th>Pick</th><th>Put in</th><th>Profit / loss</th><th>Total back</th></tr></thead><tbody>${body}</tbody></table></div>`;
  }
  const body = rows
    .map((r) => {
      const won = Number(r.pnl_usd || 0) > 0;
      const cls = won ? "act-open" : "act-close";
      const pnlCls = won ? "good" : "bad";
      return `<tr>
        <td class="mono">${esc(fmtDt(r.settled_at))}</td>
        <td class="mono">${esc(r.market_slug)}</td>
        <td>${esc(r.outcome)} / ${esc(r.winning_outcome || "-")}</td>
        <td><span class="trade-action ${cls}">${won ? "WIN" : "LOSS"}</span></td>
        <td class="mono">${esc(cents(r.entry_price))}</td>
        <td class="mono">${esc(usd(r.stake_usd))}</td>
        <td class="mono ${pnlCls}">${esc(usd(r.pnl_usd, 2, true))}</td>
        <td class="mono">${esc(usd(r.payout_usd))}</td>
      </tr>`;
    })
    .join("");
  return `<div class="table-wrap"><table><thead><tr><th>Settled</th><th>Market</th><th>Bet / Result</th><th>Outcome</th><th>Entry</th><th>Put in</th><th>Profit / loss</th><th>Total back</th></tr></thead><tbody>${body}</tbody></table></div>`;
}

function renderActivity(entries) {
  if (!entries.length) {
    return '<li class="activity-empty">No activity yet. The next 5-minute check will log here.</li>';
  }
  return entries
    .map((e) => {
      const lvl = ["trade", "win", "loss", "warn", "error"].includes(e.level) ? e.level : "info";
      const label = String(e.event || "LOG").replaceAll("_", " ").toUpperCase();
      return `<li class="activity-item is-${esc(lvl)}">
        <span class="act-time">${esc(fmtTime(e.ts))}</span>
        <span class="act-tag tag-${esc(lvl)}">${esc(label)}</span>
        <span class="act-msg">${esc(e.message)}</span>
      </li>`;
    })
    .join("");
}

const CSS = `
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

export function renderDashboardHtml(state) {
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
  const statusLabel = hasOpen
    ? `Active bet: ${activeBet.outcome}`
    : "Waiting in cash";
  const statusCls = hasOpen
    ? String(activeBet.outcome).toLowerCase() === "up"
      ? "long"
      : "short"
    : "flat";
  const retCls = acc.pnl > 0 ? "good" : acc.pnl < 0 ? "bad" : "";
  const winRate =
    stats.total_settled > 0
      ? `${((stats.wins / stats.total_settled) * 100).toFixed(0)}%`
      : "-";

  const simpleExplain = hasOpen
    ? `Currently holding a $${Number(activeBet.stake_usd).toFixed(2)} simulated bet on Bitcoin going ${activeBet.outcome} (${activeBet.timeframe} market, entered at ${cents(activeBet.entry_price)}).`
    : mkt.active_slug
    ? `Watching ${mkt.active_slug}. Live Polymarket odds: Up ${cents(mkt.up_price)} / Down ${cents(mkt.down_price)}. Only enters when its fair-value estimate beats the fee and spread.`
    : "Waiting for the next active Polymarket Bitcoin Up/Down market check (runs every 5 minutes automatically).";

  const quantPanelHtml = q
    ? `<article class="panel">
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
          <div class="row"><dt>Best side &amp; raw edge</dt><dd>${esc(q.bestSide || "-")} (${esc(((Number(q.bestRawEdge || 0)) * 100).toFixed(2))}¢)</dd></div>
          <div class="row"><dt>Fee + half-spread hurdle (11)</dt><dd>${esc(((Number(q.bestHurdle || 0)) * 100).toFixed(2))}¢ (fee ${esc(((Number(q.bestFee || 0)) * 100).toFixed(2))}¢)</dd></div>
          <div class="row"><dt>Quarter-Kelly stake (18)</dt><dd>${esc(pct(q.bestKelly, 2, false))} of equity (KL ${esc(Number(q.bestKl || 0).toFixed(4))})</dd></div>
          <div class="row"><dt>Dutch book gap (10)</dt><dd>${q.dutchBuyArb ? "ARB " : ""}${q.dutchBuyEdge != null ? esc(((Number(q.dutchBuyEdge)) * 100).toFixed(2)) + "¢" : "-"}</dd></div>
          <div class="row"><dt>Last quant decision</dt><dd>${esc(q.decision || "SKIP")}</dd></div>
        </dl>
      </div>
    </article>`
    : "";

  const errorBanner = acc.last_error
    ? `<div class="error-bar" role="alert"><strong>Latest check error:</strong> ${esc(acc.last_error)}</div>`
    : "";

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
</script>
</body>
</html>`;
}
