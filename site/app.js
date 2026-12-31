import { Chessground } from "./vendor/chessground.min.js";
import { Chess } from "./vendor/chess.min.js";

const app = document.getElementById("app");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const getJSON = (u) => fetch(u, { cache: "no-cache" }).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); });
let index = null;
let ground = null;
let keyHandler = null;

const RES = { win: ["W", "win"], loss: ["L", "loss"], draw: ["½", "draw"] };
const fmtDate = (d) => (d || "").replaceAll(".", "-");
const counts = (c = {}) =>
  ["blunder", "mistake", "inaccuracy"].filter((k) => c[k]).map((k) => `<span class="c-${k}">${c[k]} ${k === "inaccuracy" ? "inacc." : k}${c[k] > 1 && k !== "inaccuracy" ? "s" : ""}</span>`).join(" · ") || '<span class="muted">clean</span>';

async function route() {
  if (keyHandler) { document.removeEventListener("keydown", keyHandler); keyHandler = null; }
  ground = null;
  try {
    if (!index) index = await getJSON("data/index.json");
  } catch (e) {
    app.innerHTML = `<p class="pad">No data yet — the site is still being built.</p>`;
    return;
  }
  document.getElementById("who").textContent = index.user;
  document.getElementById("foot").textContent = `Updated ${new Date(index.generated_at).toLocaleString()} · analysis by Stockfish`;
  const m = location.hash.match(/^#\/g\/(\w+)/);
  if (m) return showGame(m[1]);
  showHome();
  window.scrollTo(0, 0);
}

function sparkline(values, h = 60) {
  const v = values.filter((x) => typeof x === "number");
  if (v.length < 2) return "";
  const min = Math.min(...v), max = Math.max(...v), span = Math.max(max - min, 10);
  const pts = v.map((x, i) => `${(i / (v.length - 1)) * 300},${h - 6 - ((x - min) / span) * (h - 12)}`).join(" ");
  return `<svg class="spark" viewBox="0 0 300 ${h}" preserveAspectRatio="none"><polyline points="${pts}" fill="none" stroke="#7fa650" stroke-width="2.5" vector-effect="non-scaling-stroke"/></svg>
    <div class="small muted" style="display:flex;justify-content:space-between"><span>${v[0]}</span><span>now ${v[v.length - 1]}</span></div>`;
}

// The GitHub page where one tap on "Run workflow" re-analyses (the site can't hold a token).
const RUN_URL = "https://github.com/HRotem/tintins-chess-analysis/actions/workflows/coach-site.yml";

// Ask Chess.com (from the browser) whether there are games newer than the last analysed one.
async function checkNewGames() {
  const box = document.getElementById("newgames");
  if (!box) return;
  try {
    const latest = Math.max(0, ...index.games.map((g) => g.end_time || 0));
    const arch = await getJSON(`https://api.chess.com/pub/player/${encodeURIComponent(index.user.toLowerCase())}/games/archives`);
    const urls = (arch.archives || []).slice(-2);
    let n = 0;
    for (const u of urls) {
      // A listed month can 404 (Chess.com phantom archives): skip it, keep checking the others.
      const month = await getJSON(u).catch(() => ({ games: [] }));
      n += (month.games || []).filter((g) => (g.end_time || 0) > latest && g.rules === "chess").length;
    }
    if (!document.body.contains(box)) return;
    if (n === 0) {
      box.innerHTML = `<p class="small muted" style="margin:4px 4px 0">✓ Up to date with Chess.com.</p>`;
      return;
    }
    box.innerHTML = `<section class="card" style="border:2px solid var(--accent)">
      <b>${n} new game${n > 1 ? "s" : ""} not analysed yet.</b>
      <p class="small muted" style="margin:6px 0 10px">The site updates by itself every 30 minutes. In a hurry? Tap below, then <b>Run workflow</b> — the review appears here in about 3 minutes.</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap"><a href="${RUN_URL}" target="_blank" rel="noopener"><button class="primary">Update now ↗</button></a>
      <button id="reload">Refresh</button></div></section>`;
    document.getElementById("reload").onclick = () => { index = null; route(); };
  } catch (e) {
    /* Chess.com unreachable: just skip the check. */
  }
}

function showHome() {
  const g = index.games;
  const c = index.coach || {};
  const st = c.stats || {};
  const res = st.results || {};
  // Ratings differ per time control, so chart only the mode played most.
  const modeCount = {};
  g.forEach((x) => (modeCount[x.speed] = (modeCount[x.speed] || 0) + 1));
  const mode = Object.keys(modeCount).sort((a, b) => modeCount[b] - modeCount[a])[0];
  const ratings = g.filter((x) => x.speed === mode).reverse().map((x) => x.player_elo);
  const focus = (c.focus || []).map((f) => `<li><b>${esc(f.label)}</b> <span class="muted small">(${f.count}× in last ${c.recent_games} games)</span><div class="tip">${esc(f.tip)}</div></li>`).join("");
  const openings = (st.openings || []).slice(0, 5).map((o) => `<li>${esc(o.opening)} <span class="muted small">— ${o.games} game${o.games > 1 ? "s" : ""}, ${o.avg_accuracy ?? "–"}%</span></li>`).join("");
  app.innerHTML = `
    <div id="newgames"></div>
    <section class="card">
      <h2>Last ${c.recent_games || 0} games</h2>
      <div class="stats">
        <div class="stat"><b>${st.avg_accuracy ?? "–"}</b><span>avg accuracy</span></div>
        <div class="stat"><b>${st.mistakes_per_game?.blunder ?? "–"}</b><span>blunders / game</span></div>
        <div class="stat"><b>${res.win ?? 0}-${res.loss ?? 0}-${res.draw ?? 0}</b><span>W-L-D</span></div>
      </div>
      ${sparkline(ratings) ? `<h2 style="margin-top:14px">${esc(mode[0].toUpperCase() + mode.slice(1))} rating</h2>${sparkline(ratings)}` : ""}
    </section>
    ${focus ? `<section class="card focus"><h2>🎯 What to work on</h2><ul style="padding-left:18px;margin:0">${focus}</ul>
      ${st.weakest_phase ? `<p class="small muted" style="margin-bottom:0">Most points lost in the <b>${esc(st.weakest_phase)}</b>.</p>` : ""}</section>` : ""}
    ${openings ? `<section class="card"><h2>Your openings</h2><ul style="padding-left:18px;margin:0">${openings}</ul></section>` : ""}
    <h2 class="pad" style="margin:0;padding-bottom:0">Games</h2>
    ${g.map((x) => {
      const [letter, cls] = RES[x.player_result] || ["?", "draw"];
      return `<a class="game" href="#/g/${x.id}">
        <div class="res ${cls}">${letter}</div>
        <div class="mid"><div>vs ${esc(x.opponent)} ${x.opponent_elo ? `(${x.opponent_elo})` : ""}</div>
          <div class="small muted">${fmtDate(x.date)} · ${esc(x.speed || "")} · as ${x.my_color}</div>
          <div class="dots">${counts(x.counts)}</div></div>
        <div class="acc"><b>${x.accuracy ?? "–"}</b><div class="small muted">accuracy</div></div></a>`;
    }).join("")}`;
  checkNewGames();
}

function winSvg(moves, mine) {
  const n = moves.length;
  const W = 600, H = 90;
  const val = (m) => { const w = m.win ?? 50; return mine === "white" ? w : 100 - w; };
  const x = (i) => (i / Math.max(n - 1, 1)) * W;
  const y = (v) => H - (v / 100) * H;
  const pts = moves.map((m, i) => `${x(i)},${y(val(m))}`).join(" ");
  const dots = moves.map((m, i) => (m.mine && m.mi != null && i + 1 < n ? `<circle cx="${x(i + 1)}" cy="${y(val(moves[i + 1]))}" r="5" class="dot-${m.cls}" fill="${m.cls === "blunder" ? "#e05252" : m.cls === "mistake" ? "#e69a3c" : "#d8c45a"}"/>` : "")).join("");
  return `<svg class="graph" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
    <rect width="${W}" height="${H}" fill="#302e2b"/>
    <polygon points="0,${H} ${pts} ${W},${H}" fill="#e8e6e3" opacity=".85"/>
    <line x1="0" x2="${W}" y1="${H / 2}" y2="${H / 2}" stroke="#777" stroke-dasharray="4 4"/>
    ${dots}<line id="cursor" x1="0" x2="0" y1="0" y2="${H}" stroke="#7fa650" stroke-width="3"/></svg>
    <div class="small muted">Your winning chances through the game (white area = you). Tap to jump.</div>`;
}

async function showGame(id) {
  app.innerHTML = `<p class="muted pad">Loading game…</p>`;
  let g;
  try { g = await getJSON(`data/games/${id}.json`); } catch { app.innerHTML = `<p class="pad">Game not found. <a href="#/">Back</a></p>`; return; }
  const mv = g.moves;
  const kms = g.key_moments;
  const [letter, cls] = RES[g.player_result] || ["?", "draw"];
  app.innerHTML = `
    <section class="card">
      <div style="display:flex;gap:12px;align-items:center">
        <div class="res ${cls}">${letter}</div>
        <div style="flex:1"><b>vs ${esc(g.opponent)} ${g.opponent_elo ? `(${g.opponent_elo})` : ""}</b>
          <div class="small muted">${fmtDate(g.date)} · ${esc(g.speed)} · you played ${g.my_color} · ${esc(g.opening || "")}</div></div>
        <div class="acc"><b>${g.accuracy}</b><div class="small muted">accuracy</div></div>
      </div>
      ${g.summary ? `<p style="margin-bottom:0">${esc(g.summary)}</p>` : ""}
      <p class="small" style="margin-bottom:0"><a href="${esc(g.url)}" target="_blank" rel="noopener">Open on Chess.com ↗</a></p>
    </section>
    <div class="boardwrap"><div id="board"></div></div>
    <div class="movecap" id="cap"></div>
    <div class="nav">
      <button id="first" aria-label="Previous key moment">⏮</button><button id="prev" aria-label="Previous move">◀</button><button id="next" aria-label="Next move">▶</button><button id="last" aria-label="Next key moment">⏭</button>
    </div>
    <div class="small muted" id="kmlabel" style="text-align:center;margin-top:-4px"></div>
    <div class="nav" id="linebar" hidden><button id="exitline" class="primary">Back to the game</button></div>
    <div class="card" style="padding:10px">${winSvg(mv, g.my_color)}</div>
    <h2 class="pad" style="margin:0;padding-bottom:0">Key moments (${kms.length})</h2>
    ${kms.length ? "" : `<p class="pad">No mistakes flagged — great game!</p>`}
    ${kms.map((k) => `
      <section class="card moment ${k.cls}" id="km${k.index}">
        <h3><span class="badge ${k.cls}">${k.cls}</span> ${esc(k.label)} <span class="muted small">−${Math.round(k.drop)}%</span></h3>
        <p>❌ ${esc(k.what)}</p>
        ${k.better ? `<p>✅ ${esc(k.better)}</p>` : ""}
        <div class="tip">💡 ${esc(k.tip)}</div>
        <div class="row"><button data-show="${k.index}">Show on board</button>${k.best_line_uci?.length ? `<button data-line="${k.index}" class="primary">Play the better line ▶</button>` : ""}</div>
      </section>`).join("")}`;

  const orient = g.my_color;
  ground = Chessground(document.getElementById("board"), {
    orientation: orient, viewOnly: true, coordinates: true, animation: { duration: 180 },
    drawable: { enabled: false, visible: true },
  });
  const cap = document.getElementById("cap");
  const linebar = document.getElementById("linebar");
  const cursor = document.getElementById("cursor");
  let k = 0;
  let line = null; // { km, step, fens: [], sans: [], ucis: [] }

  const toSq = (u) => (u ? [u.slice(0, 2), u.slice(2, 4)] : undefined);
  let render = function () {
    document.querySelectorAll(".moment.active").forEach((e) => e.classList.remove("active"));
    if (line) {
      const fen = line.fens[line.step];
      const last = line.step > 0 ? toSq(line.ucis[line.step - 1]) : undefined;
      ground.set({ fen, lastMove: last, drawable: { autoShapes: [] } });
      cap.innerHTML = `<span class="muted">Better line:</span> ` + line.sans.map((s, i) => (i === line.step - 1 ? `<b style="color:#7fa650">${esc(s)}</b>` : esc(s))).join(" ");
      linebar.hidden = false;
      document.getElementById(`km${line.km.index}`)?.classList.add("active");
      return;
    }
    linebar.hidden = true;
    const node = mv[k];
    const prev = k > 0 ? mv[k - 1] : null;
    const shapes = [];
    let text = k === 0 ? "Start of the game" : `${Math.ceil(k / 2)}${k % 2 ? "." : "..."} ${esc(prev.san)}`;
    if (node.mine && node.mi != null && node.san) {
      const [a, b] = toSq(node.uci);
      shapes.push({ orig: a, dest: b, brush: "red" });
      if (node.best_uci && node.best_uci !== node.uci) { const [c, d] = toSq(node.best_uci); shapes.push({ orig: c, dest: d, brush: "green" }); }
      text = `You played <b class="c-${node.cls}">${esc(node.san)}</b> here (${node.cls}). Better: <b style="color:#7fa650">${esc(node.best_san)}</b>`;
      document.getElementById(`km${node.mi}`)?.classList.add("active");
    }
    ground.set({ fen: node.fen, lastMove: prev ? toSq(prev.uci) : undefined, drawable: { autoShapes: shapes } });
    cap.innerHTML = text;
    if (cursor) { const X = (k / Math.max(mv.length - 1, 1)) * 600; cursor.setAttribute("x1", X); cursor.setAttribute("x2", X); }
  }
  const renderMoves = render;
  render = () => {
    renderMoves();
    const at = line ? line.km.ply - 1 : k;
    const i = kmNodes.indexOf(at);
    document.getElementById("first").disabled = !kmNodes.some((n) => n < at) && !line;
    document.getElementById("last").disabled = !kmNodes.some((n) => n > at);
    document.getElementById("kmlabel").textContent = !kmNodes.length ? "" :
      i >= 0 ? `Key moment ${i + 1} of ${kmNodes.length} · ⏮ ⏭ jump between them` : "⏮ ⏭ jump to key moments";
  };
  const go = (n) => { if (line) { line.step = Math.max(0, Math.min(line.fens.length - 1, n === "first" ? 0 : n === "last" ? line.fens.length - 1 : line.step + n)); } else { k = Math.max(0, Math.min(mv.length - 1, n === "first" ? 0 : n === "last" ? mv.length - 1 : k + n)); } render(); };
  // ⏮ / ⏭ jump straight between key moments (◀ / ▶ still step one move at a time).
  const kmNodes = kms.map((x) => x.ply - 1).sort((a, b) => a - b);
  const jumpKm = (dir) => {
    if (line) { k = line.km.ply - 1; line = null; }
    const target = dir < 0 ? kmNodes.filter((n) => n < k).pop() : kmNodes.find((n) => n > k);
    if (target !== undefined) k = target;
    render();
  };
  document.getElementById("first").onclick = () => jumpKm(-1);
  document.getElementById("prev").onclick = () => go(-1);
  document.getElementById("next").onclick = () => go(1);
  document.getElementById("last").onclick = () => jumpKm(1);
  document.getElementById("exitline").onclick = () => { const p = line.km.ply - 1; line = null; k = p; render(); };
  keyHandler = (e) => { if (e.key === "ArrowLeft") go(-1); if (e.key === "ArrowRight") go(1); if (e.key === "ArrowUp") jumpKm(-1); if (e.key === "ArrowDown") jumpKm(1); };
  document.addEventListener("keydown", keyHandler);
  const svg = app.querySelector(".graph");
  svg.addEventListener("pointerdown", (e) => {
    const r = svg.getBoundingClientRect();
    line = null; k = Math.round(((e.clientX - r.left) / r.width) * (mv.length - 1)); render();
  });
  const boardTop = () => document.querySelector(".boardwrap").scrollIntoView({ behavior: "smooth", block: "start" });
  app.querySelectorAll("[data-show]").forEach((b) => (b.onclick = () => { line = null; k = kms[+b.dataset.show].ply - 1; render(); boardTop(); }));
  app.querySelectorAll("[data-line]").forEach((b) => (b.onclick = () => {
    const km = kms[+b.dataset.line];
    const c = new Chess(km.fen_before);
    const fens = [c.fen()], sans = [], ucis = [];
    for (const u of km.best_line_uci) {
      try { const r = c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }); sans.push(r.san); ucis.push(u); fens.push(c.fen()); } catch { break; }
    }
    line = { km, step: 1, fens, sans, ucis };
    render(); boardTop();
  }));
  // Open at the biggest mistake if there is one.
  const worst = kms.slice().sort((a, b) => b.drop - a.drop)[0];
  k = worst ? worst.ply - 1 : 0;
  render();
  window.scrollTo(0, 0);
}

window.addEventListener("hashchange", route);
route();
