// Progress: how your results, accuracy and typical mistakes change over time.
import { S, app, esc, store, streak, themeLabel, weaknesses, THEMES } from "./common.js";

const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
const fix = (n, d = 1) => (n == null ? "–" : n.toFixed(d));
const charts = [];

/** One line over your games, oldest to newest; tap or hover for the exact value. */
function lineChart(points, name, unit = "") {
  const pts = points.filter((p) => typeof p.v === "number");
  if (pts.length < 2) return `<p class="muted small">Not enough games yet.</p>`;
  const W = 340, H = 120, L = 34, B = 6, T = 10, R = 8;
  const vals = pts.map((p) => p.v);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  if (hi - lo < 10) { lo -= 5; hi += 5; }
  const x = (i) => L + (i / (pts.length - 1)) * (W - L - R);
  const y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const id = charts.push({ pts, x, y, W, unit }) - 1;
  const mid = (lo + hi) / 2;
  return `<div class="chart" data-chart="${id}"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(name)}: from ${vals[0]}${unit} to ${vals.at(-1)}${unit} over ${pts.length} games">
      ${[lo, mid, hi].map((v) => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="grid"/><text x="${L - 5}" y="${y(v) + 4}" text-anchor="end">${Math.round(v)}</text>`).join("")}
      <polyline points="${pts.map((p, i) => `${x(i)},${y(p.v)}`).join(" ")}" class="ln"/>
      <circle cx="${x(pts.length - 1)}" cy="${y(vals.at(-1))}" r="4" class="pt"/></svg>
    <div class="small muted tipline">Latest: <b>${vals.at(-1)}${unit}</b> · tap the chart for any game</div></div>`;
}
function wireCharts() {
  app.querySelectorAll("[data-chart]").forEach((el) => {
    const d = charts[+el.dataset.chart], svg = el.querySelector("svg"), dot = el.querySelector(".pt"), tip = el.querySelector(".tipline");
    const at = (e) => {
      const r = svg.getBoundingClientRect(), px = ((e.clientX - r.left) / r.width) * d.W;
      let i = 0;
      d.pts.forEach((_, k) => { if (Math.abs(d.x(k) - px) < Math.abs(d.x(i) - px)) i = k; });
      const p = d.pts[i];
      dot.setAttribute("cx", d.x(i)); dot.setAttribute("cy", d.y(p.v));
      tip.innerHTML = `<b>${p.v}${d.unit}</b> · vs ${esc(p.g.opponent)}, ${esc((p.g.date || "").replaceAll(".", "-"))} · <a href="#/g/${p.g.id}">open</a>`;
    };
    svg.addEventListener("pointerdown", at);
    svg.addEventListener("pointermove", at);
  });
}
const bars = (rows) => {
  const max = Math.max(...rows.map((r) => r.v), 0.001);
  return `<div class="bars">${rows.map((r) => `<div class="brow" title="${esc(r.label)}: ${esc(r.text)}"><div class="small">${esc(r.label)}</div><div class="track"><i style="width:${(100 * r.v) / max}%"></i></div><b class="small">${esc(r.text)}</b></div>`).join("")}</div>`;
};
function change(now, old, lowerIsBetter) {
  if (now == null || old == null) return "";
  const d = now - old;
  if (Math.abs(d) < 0.05) return `<em class="muted">no change</em>`;
  const good = lowerIsBetter ? d < 0 : d > 0;
  return `<em class="${good ? "c-good" : "c-mistake"}">${d > 0 ? "▲" : "▼"} ${fix(Math.abs(d))} ${good ? "better" : "worse"}</em>`;
}

export function showProgress() {
  charts.length = 0;
  const g = S.index.games;
  if (!g.length) { app.innerHTML = `<p class="pad">No analysed games yet.</p>`; return; }
  const modes = {};
  g.forEach((x) => (modes[x.speed] = (modes[x.speed] || 0) + 1));
  const mode = Object.keys(modes).sort((a, b) => modes[b] - modes[a])[0];
  const same = g.filter((x) => x.speed === mode);
  const oldFirst = same.slice().reverse();
  const n = Math.min(10, Math.floor(same.length / 2));
  const recent = same.slice(0, n), earlier = same.slice(n, 2 * n);
  const acc = (l) => avg(l.map((x) => x.accuracy).filter((v) => v != null));
  const per = (l, k) => avg(l.map((x) => x.counts?.[k] || 0));
  const weak = weaknesses(g.slice(0, 20));
  const share = (color) => { const l = g.filter((x) => x.my_color === color); return { n: l.length, pct: l.length ? Math.round((100 * l.filter((x) => x.player_result === "win").length) / l.length) : 0 }; };
  const w = share("white"), b = share("black");
  const phase = {};
  g.slice(0, 20).forEach((x) => Object.entries(x.phase_loss || {}).forEach(([k, v]) => (phase[k] = (phase[k] || 0) + v)));
  const total = Object.values(phase).reduce((x, y) => x + y, 0);
  const timed = same.flatMap((x) => x.slips || []).filter((s) => typeof s.s === "number" && typeof s.c === "number");
  const fast = timed.filter((s) => s.s <= 5 && s.c >= 120).length;
  const cards = Object.values(store.cards);
  const pz = store.puzzle;
  app.innerHTML = `
    ${n >= 3 ? `<section class="card"><h2>Last ${n} ${esc(mode)} games vs the ${n} before</h2><div class="stats">
      <div class="stat"><b>${fix(acc(recent))}</b><span>accuracy</span>${change(acc(recent), acc(earlier))}</div>
      <div class="stat"><b>${fix(per(recent, "blunder"))}</b><span>blunders / game</span>${change(per(recent, "blunder"), per(earlier, "blunder"), true)}</div>
      <div class="stat"><b>${fix(per(recent, "mistake"))}</b><span>mistakes / game</span>${change(per(recent, "mistake"), per(earlier, "mistake"), true)}</div></div></section>` : ""}
    <section class="card"><h2>${esc(mode[0].toUpperCase() + mode.slice(1))} rating</h2>${lineChart(oldFirst.map((x) => ({ v: x.player_elo, g: x })), "Rating")}</section>
    <section class="card"><h2>Accuracy per game</h2>${lineChart(oldFirst.map((x) => ({ v: x.accuracy, g: x })), "Accuracy", "%")}</section>
    ${weak.length ? `<section class="card"><h2>What costs you most</h2><p class="small muted">Blunders and mistakes in your last ${Math.min(20, g.length)} games. Mistakes without one clear cause aren't counted here.</p>
      ${bars(weak.slice(0, 5).map(([t, v]) => ({ label: themeLabel(t), v, text: `${v}×` })))}
      <a class="btn primary wide" href="#/t/mistakes/${esc(weak[0][0])}">Practise your most common one</a>
      <a class="btn wide" href="#/t/puzzles/${THEMES[weak[0][0]]?.puzzle || "mateIn1"}">Matching puzzles</a></section>` : ""}
    ${total ? `<section class="card"><h2>Where your points go</h2>${bars(["opening", "middlegame", "endgame"].map((k) => ({ label: k[0].toUpperCase() + k.slice(1), v: phase[k] || 0, text: `${Math.round((100 * (phase[k] || 0)) / total)}%` })))}</section>` : ""}
    ${timed.length >= 5 ? `<section class="card"><h2>⏱ Your clock</h2><p><b>${fast} of ${timed.length}</b> big mistakes (${esc(mode)}) were played within 5 seconds while you still had 2 minutes or more.</p>
      ${fast / timed.length >= 0.25 ? `<p class="tip">You have time to spare. Count to five and check for captures before you move.</p>` : `<p class="tip">Rushing isn't your main problem.</p>`}</section>` : ""}
    <section class="card"><h2>Wins by colour</h2>${bars([{ label: `White (${w.n} games)`, v: w.pct, text: `${w.pct}%` }, { label: `Black (${b.n} games)`, v: b.pct, text: `${b.pct}%` }])}</section>
    <section class="card"><h2>Your training</h2><div class="stats">
      <div class="stat"><b>${streak()}</b><span>day streak</span></div><div class="stat"><b>${cards.length}</b><span>positions practised</span></div><div class="stat"><b>${pz.n ? Math.round(pz.rating) : "–"}</b><span>puzzle level</span></div></div>
      <p class="small muted" style="margin-bottom:0">Training progress is saved in this browser, so your phone and computer each keep their own.</p></section>`;
  wireCharts();
}
