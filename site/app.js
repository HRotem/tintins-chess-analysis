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
  document.body.classList.toggle("gamemode", !!m);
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
  const W = 600, H = 60;
  const val = (m) => { const w = m.win ?? 50; return mine === "white" ? w : 100 - w; };
  const x = (i) => (i / Math.max(n - 1, 1)) * W;
  const y = (v) => H - (v / 100) * H;
  const pts = moves.map((m, i) => `${x(i)},${y(val(m))}`).join(" ");
  const col = (c) => (c === "blunder" ? "#e05252" : c === "mistake" ? "#e69a3c" : "#d8c45a");
  const ticks = moves.map((m, i) => (m.mine && m.mi != null && i + 1 < n ? `<line x1="${x(i)}" x2="${x(i)}" y1="0" y2="${H}" stroke="${col(m.cls)}" stroke-width="4" opacity=".9"/>` : "")).join("");
  return `<svg class="graph" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-label="Winning chances; tap to jump">
    <rect width="${W}" height="${H}" fill="#302e2b"/>
    <polygon points="0,${H} ${pts} ${W},${H}" fill="#e8e6e3" opacity=".8"/>
    <line x1="0" x2="${W}" y1="${H / 2}" y2="${H / 2}" stroke="#777" stroke-dasharray="4 4"/>
    ${ticks}<line id="cursor" x1="0" x2="0" y1="0" y2="${H}" stroke="#7fa650" stroke-width="5"/></svg>`;
}

// Game view: one screen, no page scrolling. Board on top, then a thin win-chance strip, a row of
// key-moment chips, the coach panel (the only part that scrolls, if ever) and the nav buttons.
async function showGame(id) {
  app.innerHTML = `<p class="muted pad">Loading game…</p>`;
  let g;
  try { g = await getJSON(`data/games/${id}.json`); } catch { app.innerHTML = `<p class="pad">Game not found. <a href="#/">Back</a></p>`; return; }
  const mv = g.moves;
  const kms = g.key_moments;
  const [letter, cls] = RES[g.player_result] || ["?", "draw"];
  const moveNo = (ply) => `${Math.ceil(ply / 2)}${ply % 2 ? "." : "…"}`;
  app.innerHTML = `
    <div class="gv">
      <div class="gv-top">
        <a href="#/" class="back" aria-label="All games">‹</a>
        <div class="res ${cls} sm">${letter}</div>
        <div class="gv-title"><b>vs ${esc(g.opponent)}${g.opponent_elo ? ` (${g.opponent_elo})` : ""}</b>
          <span class="muted small">${fmtDate(g.date)} · ${esc(g.speed)}</span></div>
        <div class="gv-acc"><b>${g.accuracy}</b><span class="muted small">acc.</span></div>
      </div>
      <div class="gv-main">
        <div class="gv-left">
          <div class="gv-board"><div id="board"></div></div>
          ${winSvg(mv, g.my_color)}
        </div>
        <div class="gv-right">
          <div class="chips" id="chips">${kms.map((k) => `<button class="chip ${k.cls}" data-km="${k.index}"><i></i>${esc(k.label)}</button>`).join("") || `<span class="muted small" style="padding:6px">No mistakes flagged — great game!</span>`}</div>
          <div class="gv-panel" id="panel"></div>
          <div class="gv-nav">
            <button id="first" aria-label="Previous key moment">⏮</button><button id="prev" aria-label="Previous move">◀</button><button id="next" aria-label="Next move">▶</button><button id="last" aria-label="Next key moment">⏭</button>
          </div>
        </div>
      </div>
    </div>`;

  ground = Chessground(document.getElementById("board"), {
    orientation: g.my_color, viewOnly: true, coordinates: true, animation: { duration: 180 },
    drawable: { enabled: false, visible: true },
  });
  const panel = document.getElementById("panel");
  const chips = document.getElementById("chips");
  const cursor = document.getElementById("cursor");
  const kmNodes = kms.map((x) => x.ply - 1).sort((a, b) => a - b);
  let k = 0;
  let line = null; // { km, kind: "better"|"played", step, fens, steps }
  const toSq = (u) => (u ? [u.slice(0, 2), u.slice(2, 4)] : undefined);

  function openLine(km, kind) {
    const story0 = (kind === "better" ? km.better_story : km.played_story) || { steps: [] };
    const c = new Chess(km.fen_before);
    const fens = [c.fen()], steps = [];
    for (const x of story0.steps) {
      try { c.move({ from: x.uci.slice(0, 2), to: x.uci.slice(2, 4), promotion: x.uci[4] }); steps.push(x); fens.push(c.fen()); } catch { break; }
    }
    line = { km, kind, step: 0, fens, steps };
    render();
  }

  function momentPanel(km) {
    return `
      <div class="ph"><span class="badge ${km.cls}">${km.cls}</span> <b>${esc(km.label)}</b> <span class="muted small">−${Math.round(km.drop)}%</span>
        <span class="muted small" style="margin-left:auto">${kmNodes.indexOf(km.ply - 1) + 1}/${kmNodes.length}</span></div>
      <p>❌ ${esc(km.what)}</p>
      ${km.better ? `<p>✅ ${esc(km.better.replace(/ Example line: .*$/, ""))}</p>` : ""}
      ${km.better_story?.steps?.length ? `<button class="primary wide" data-open="better">▶ See why ${esc(km.best_san)} is better</button>` : ""}
      <p class="tip">💡 ${esc(km.tip)}</p>`;
  }

  function linePanel() {
    const { km, kind, step, steps } = line;
    const isBetter = kind === "better";
    const done = step >= steps.length;
    const story0 = isBetter ? km.better_story : km.played_story;
    return `
      <div class="tabs">
        <button data-open="better" class="${isBetter ? "on" : ""}">✅ ${esc(km.best_san)}</button>
        <button data-open="played" class="${isBetter ? "" : "on"}">❌ ${esc(km.label.replace(/^\d+\.+/, ""))}</button>
        <button data-close class="x" aria-label="Back to the game">✕</button>
      </div>
      <ol class="steps">${steps.map((x, i) => {
        const shown = i < step;
        return `<li data-step="${i + 1}" class="${x.by}${i === step - 1 ? " cur" : ""}${shown ? "" : " future"}">${shown ? esc(x.text) : i === step ? `<i>Tap ▶ — what happens next?</i>` : "…"}</li>`;
      }).join("")}</ol>
      ${step === 0 ? `<p class="muted small">Position before your move. The blue arrow shows the next move.</p>` : ""}
      ${done ? `<p class="result"><b>${esc(story0.summary)}</b></p><p class="why">💡 ${esc(km.why_better)}</p>
        <button class="wide" data-open="${isBetter ? "played" : "better"}">${isBetter ? "Now see what happens after your move ▶" : `Compare with ${esc(km.best_san)} ▶`}</button>` : ""}`;
  }

  function render() {
    let at;
    if (line) {
      const st = line.steps;
      const last = line.step > 0 ? toSq(st[line.step - 1].uci) : undefined;
      const next = line.step < st.length ? toSq(st[line.step].uci) : null;
      ground.set({ fen: line.fens[line.step], lastMove: last, drawable: { autoShapes: next ? [{ orig: next[0], dest: next[1], brush: "blue" }] : [] } });
      panel.innerHTML = linePanel();
      at = line.km.ply - 1;
    } else {
      const node = mv[k];
      const prev = k > 0 ? mv[k - 1] : null;
      const shapes = [];
      const km = node.mine && node.mi != null && node.san ? kms[node.mi] : null;
      if (km) {
        const [a, b] = toSq(node.uci);
        shapes.push({ orig: a, dest: b, brush: "red" });
        if (node.best_uci && node.best_uci !== node.uci) { const [c, d] = toSq(node.best_uci); shapes.push({ orig: c, dest: d, brush: "green" }); }
        panel.innerHTML = momentPanel(km);
      } else {
        const where = k === 0 ? "Start of the game" : `After ${moveNo(k)} ${esc(prev.san)}`;
        panel.innerHTML = `<div class="ph"><b>${where}</b></div>
          ${g.summary ? `<p>${esc(g.summary)}</p>` : ""}
          <p class="muted small">Tap a key moment above, or ⏮ ⏭ to jump between them. <a href="${esc(g.url)}" target="_blank" rel="noopener">Chess.com ↗</a></p>`;
      }
      ground.set({ fen: node.fen, lastMove: prev ? toSq(prev.uci) : undefined, drawable: { autoShapes: shapes } });
      at = k;
    }
    panel.scrollTop = 0;
    if (line) panel.querySelector("li.cur, li.future")?.scrollIntoView({ block: "nearest" });
    // chips + nav state
    const activeIdx = kmNodes.indexOf(at);
    chips.querySelectorAll(".chip").forEach((c) => {
      const on = kms[+c.dataset.km].ply - 1 === at && activeIdx >= 0;
      c.classList.toggle("on", on);
      if (on) chips.scrollTo({ left: c.offsetLeft - chips.clientWidth / 2 + c.clientWidth / 2, behavior: "smooth" });
    });
    document.getElementById("first").disabled = !kmNodes.some((n) => n < at) && !line;
    document.getElementById("last").disabled = !kmNodes.some((n) => n > at);
    const X = (at / Math.max(mv.length - 1, 1)) * 600;
    cursor.setAttribute("x1", X); cursor.setAttribute("x2", X);
    panel.querySelectorAll("[data-open]").forEach((b) => (b.onclick = () => openLine(line ? line.km : kms[mv[k].mi], b.dataset.open)));
    panel.querySelector("[data-close]")?.addEventListener("click", () => { k = line.km.ply - 1; line = null; render(); });
    panel.querySelectorAll("li[data-step]").forEach((li) => (li.onclick = () => { if (+li.dataset.step <= line.step + 1) { line.step = +li.dataset.step; render(); } }));
  }

  const go = (d) => {
    if (line) line.step = Math.max(0, Math.min(line.fens.length - 1, line.step + d));
    else k = Math.max(0, Math.min(mv.length - 1, k + d));
    render();
  };
  // ⏮ / ⏭ jump straight between key moments (◀ / ▶ step one move, or one move of a line).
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
  chips.querySelectorAll(".chip").forEach((c) => (c.onclick = () => { line = null; k = kms[+c.dataset.km].ply - 1; render(); }));
  keyHandler = (e) => { if (e.key === "ArrowLeft") go(-1); if (e.key === "ArrowRight") go(1); if (e.key === "ArrowUp") jumpKm(-1); if (e.key === "ArrowDown") jumpKm(1); };
  document.addEventListener("keydown", keyHandler);
  const svg = app.querySelector(".graph");
  svg.addEventListener("pointerdown", (e) => {
    const r = svg.getBoundingClientRect();
    line = null; k = Math.round(((e.clientX - r.left) / r.width) * (mv.length - 1)); render();
  });
  // Open at the biggest mistake if there is one.
  const worst = kms.slice().sort((a, b) => b.drop - a.drop)[0];
  k = worst ? worst.ply - 1 : 0;
  render();
}

window.addEventListener("hashchange", route);
route();
