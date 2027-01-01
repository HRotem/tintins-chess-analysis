import { Chess, Chessground, GOAL, S, alive, app, clearCache, dayKey, dueCards, esc, fmtDate, getJSON, load, plural, save, store, streak,
  themeLabel, tick, today, weaknesses } from "./common.js";
import { showPractice, trainMistakes, trainPuzzles } from "./train.js";
import { showPlay, showPlaySetup } from "./play.js";
import { showProgress } from "./progress.js";

let ground = null;
let loadedAt = 0;

const RES = { win: ["W", "win"], loss: ["L", "loss"], draw: ["½", "draw"] };
const counts = (c = {}) =>
  ["blunder", "mistake", "inaccuracy"].filter((k) => c[k]).map((k) => `<span class="c-${k}">${c[k]} ${k === "inaccuracy" ? "inacc." : k}${c[k] > 1 && k !== "inaccuracy" ? "s" : ""}</span>`).join(" · ") || '<span class="muted">clean</span>';

// Full-screen board pages hide the header and tab bar.
const PAGES = [
  [/^#\/g\/(\w+)(?:\/(\d+))?$/, (m) => showGame(m[1], +m[2] || 0), "games", true],
  [/^#\/o\/([\w-]+)(?:\?(\d+))?$/, (m) => showGuide(m[1], +m[2] || 0), "openings", true],
  [/^#\/t\/card\/([\w-]+)$/, (m) => trainMistakes(m[1], true), "practice", true],
  [/^#\/t\/mistakes(?:\/(\w+))?$/, (m) => trainMistakes(m[1]), "practice", true],
  [/^#\/t\/puzzles(?:\/(\w+))?$/, (m) => trainPuzzles(m[1]), "practice", true],
  [/^#\/play\/(white|black|resume)(?:\/(.+))?$/, (m) => showPlay(m[1], m[2]), "practice", true],
  [/^#\/play$/, showPlaySetup, "practice"],
  [/^#\/practice$/, showPractice, "practice"],
  [/^#\/games$/, showGames, "games"],
  [/^#\/openings$/, showOpenings, "openings"],
  [/^#\/progress$/, showProgress, "progress"],
];

async function route() {
  S.cleanup?.();
  S.cleanup = null; S.keyHandler = null; ground = null;
  const token = ++S.token;
  if (!S.index) {
    try {
      S.index = await getJSON("data/index.json");
      loadedAt = Date.now();
    } catch {
      if (!alive(token)) return;
      document.body.classList.remove("gamemode");
      app.innerHTML = `<section class="card"><p>Couldn't load your games. Check your connection.</p><button class="primary wide" id="retry">Try again</button></section>`;
      document.getElementById("retry").onclick = route;
      return;
    }
    if (!alive(token)) return;
  }
  document.getElementById("who").textContent = S.index.user;
  document.getElementById("foot").textContent = `Updated ${new Date(S.index.generated_at).toLocaleString()} · analysis by Stockfish`;
  let page = [null, showHome, "today"], match = null;
  for (const x of PAGES) if ((match = location.hash.match(x[0]))) { page = x; break; }
  document.body.classList.toggle("gamemode", !!page[3]);
  document.querySelectorAll(".tabbar a").forEach((a) => (a.dataset.tab === page[2] ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
  window.scrollTo(0, 0);
  page[1](match);
}

// The GitHub page where one tap on "Run workflow" re-analyses (the site can't hold a token).
const RUN_URL = "https://github.com/HRotem/tintins-chess-analysis/actions/workflows/coach-site.yml";

// On your own computer (scripts/run_coach.py) the page can fetch and analyse games itself.
const isLocal = !location.hostname.endsWith("github.io") && getJSON("api/status").then((s) => s.local === true).catch(() => false);
const reloadData = () => { S.index = null; clearCache(); route(); };

/** The local version's update card: one button, live progress, then the new games appear. */
function localUpdate(box, note = "") {
  const shown = () => document.body.contains(box);
  const idle = (text) => {
    box.innerHTML = `<section class="card update"><span class="small" role="status">${text}</span><button class="primary">Get new games</button></section>`;
    box.querySelector("button").onclick = async () => {
      busy({});
      try {
        const r = await fetch("api/update", { method: "POST", headers: { "X-Coach": "1" } });
        if (!r.ok) throw new Error(r.status);
        poll();
      } catch { lost(); }
    };
  };
  const lost = () => shown() && idle("Chess Coach isn't running on your computer. Start it again, then try once more.");
  const busy = (s) => {
    const text = s.total ? `Analysing game ${Math.min(s.done + 1, s.total)} of ${s.total}…` : "Checking Chess.com for new games…";
    box.innerHTML = `<section class="card update"><span class="small" role="status">${text}</span><button disabled>Working…</button></section>`;
  };
  const poll = async (watched = true) => {
    let s;
    try { s = await getJSON("api/status"); } catch { return lost(); }
    if (!shown()) return;
    if (s.running) { busy(s); return setTimeout(poll, 800); }
    if (s.error) return idle(`Couldn't update: ${esc(s.error)}`);
    if (!watched) return idle(note || "Just finished a game?");
    updateNote = s.added ? `✓ Added ${plural(s.added, "new game")}.` : "✓ No new games. You're up to date.";
    reloadData();
  };
  poll(false);
}
let updateNote = "";

// Ask Chess.com (from the browser) whether there are games newer than the last analysed one.
async function checkNewGames() {
  const box = document.getElementById("newgames");
  if (!box) return;
  if (await isLocal) {
    const note = updateNote;
    updateNote = "";
    if (document.body.contains(box)) localUpdate(box, note);
    return;
  }
  try {
    const latest = Math.max(0, ...S.index.games.map((g) => g.end_time || 0));
    const arch = await getJSON(`https://api.chess.com/pub/player/${encodeURIComponent(S.index.user.toLowerCase())}/games/archives`);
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
    document.getElementById("reload").onclick = reloadData;
  } catch (e) {
    /* Chess.com unreachable: just skip the check. */
  }
}

const gameRow = (x) => {
  const [letter, cls] = RES[x.player_result] || ["?", "draw"];
  return `<a class="game" href="#/g/${x.id}">
    <div class="res ${cls}">${letter}</div>
    <div class="mid"><div>vs ${esc(x.opponent)} ${x.opponent_elo ? `(${x.opponent_elo})` : ""}</div>
      <div class="small muted">${fmtDate(x.date)} · ${esc(x.speed || "")} · as ${x.my_color}</div>
      <div class="dots">${counts(x.counts)}</div></div>
    <div class="acc"><b>${x.accuracy ?? "–"}</b><div class="small muted">accuracy</div></div></a>`;
};

/** The opening line to practise next: from your most-played guides, the one practised longest ago. */
function nextLine(guides) {
  const games = Object.fromEntries((S.index.openings || []).map((o) => [o.id, o.games]));
  const lines = guides.slice().sort((a, b) => (games[b.id] || 0) - (games[a.id] || 0)).slice(0, 3)
    .flatMap((gd) => gd.lines.map((l, i) => ({ gd, l, i, at: store.lines[`${gd.id}/${l.id}`] || "" })));
  return lines.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))[0];
}

async function showHome() {
  const token = S.token, g = S.index.games;
  app.innerHTML = `<div id="newgames"></div><section class="card" id="plan"><h2>Today's training</h2><p class="muted small">Loading…</p></section>
    ${g.length ? `<h2 class="sec">Your last game</h2>${gameRow(g[0])}` : ""}<div id="focus"></div>
    ${g.length > 1 ? `<h2 class="sec">Earlier games</h2>${g.slice(1, 4).map(gameRow).join("")}<a class="btn wide" href="#/games">All ${g.length} games</a>` : ""}`;
  checkNewGames();
  const weak = weaknesses(g.slice(0, 20))[0];
  if (weak) {
    const tip = (S.index.coach?.focus || []).find((f) => f.theme === weak[0])?.tip;
    document.getElementById("focus").innerHTML = `<section class="card"><h2>🎯 Your main thing to fix</h2><p><b>${esc(themeLabel(weak[0]))}</b> <span class="muted small">— ${plural(weak[1], "time")} in your last ${Math.min(20, g.length)} games</span></p>
      ${tip ? `<p class="small muted">${esc(tip)}</p>` : ""}<a class="btn wide" href="#/t/mistakes/${esc(weak[0])}">Practise these positions</a></section>`;
  }
  const [cards, guides] = await Promise.all([load("data/mistakes.json").catch(() => []), loadGuides().catch(() => [])]);
  if (!alive(token)) return;
  const t = today(), due = dueCards(cards).length, line = guides.length ? nextLine(guides) : null;
  const goalM = Math.min(GOAL.m, due + (t.m || 0));
  const rows = [
    goalM ? ["#/t/mistakes", "Fix your own mistakes", t.m || 0, goalM] : null,
    ["#/t/puzzles", "Puzzles for your weak spots", t.p || 0, GOAL.p],
    line ? [`#/o/${line.gd.id}?${line.i}`, `Opening: ${line.gd.title}, ${line.l.name}`, t.o || 0, GOAL.o] : null,
  ].filter(Boolean);
  const next = rows.find((r) => r[2] < r[3]);
  const days = streak();
  document.getElementById("plan").innerHTML = `<div class="ph"><h2>Today's training</h2>${days ? `<span class="small">🔥 ${plural(days, "day")}</span>` : ""}</div>
    ${rows.map(([href, name, n, goal]) => `<a class="task${n >= goal ? " done" : ""}" href="${href}"><i>${n >= goal ? "✓" : ""}</i><span>${esc(name)}</span><b class="small">${Math.min(n, goal)}/${goal}</b></a>`).join("")}
    ${next ? `<a class="btn primary wide" href="${next[0]}">${rows.some((r) => r[2]) ? "Continue" : "Start"}</a>` : `<p class="why">🎉 Done for today. Go play a game, or keep practising.</p>`}`;
}

function showGames() {
  let filter = "all";
  const tests = { all: () => true, loss: (x) => x.player_result === "loss", win: (x) => x.player_result === "win", white: (x) => x.my_color === "white", black: (x) => x.my_color === "black" };
  const names = { all: "All", loss: "Losses", win: "Wins", white: "As White", black: "As Black" };
  const draw = () => {
    const list = S.index.games.filter(tests[filter]);
    app.innerHTML = `<div class="wrap">${Object.keys(names).map((k) => `<button class="pill ${k === filter ? "on" : ""}" data-f="${k}" aria-pressed="${k === filter}">${names[k]}</button>`).join("")}</div>
      ${list.map(gameRow).join("") || `<p class="muted pad">No games here.</p>`}`;
    app.querySelectorAll("[data-f]").forEach((b) => (b.onclick = () => { filter = b.dataset.f; draw(); }));
  };
  draw();
}

// ---------------------------------------------------------------- openings
const loadGuides = async () => (await load("openings.json")).guides;
const fenAfter = (sans) => { const c = new Chess(); for (const x of sans) c.move(x); return c.fen(); };

function showOpenings() {
  app.innerHTML = `<section class="card"><h2>📖 Your openings</h2><p class="small muted">Learn the plan move by move, then play it from memory.</p><div id="openings">Loading…</div></section>`;
  showOpeningCards();
}

async function showOpeningCards() {
  const box = document.getElementById("openings");
  if (!box) return;
  let guides;
  try { guides = await loadGuides(); } catch { box.textContent = "Couldn't load the openings."; return; }
  if (!document.body.contains(box)) return;
  const stats = Object.fromEntries((S.index.openings || []).map((o) => [o.id, o]));
  const sorted = guides.slice().sort((a, b) => (stats[b.id]?.games || 0) - (stats[a.id]?.games || 0));
  box.innerHTML = sorted.map((gd) => {
    const st = stats[gd.id] || { games: 0, deviations: [] };
    const r = st.results || {};
    const dev = st.deviations?.[0];
    return `<a class="ocard" href="#/o/${gd.id}">
      <div class="mini" data-fen="${esc(fenAfter(gd.lines[0].moves.map((m) => m[0])))}" data-orient="${gd.color}"></div>
      <div class="otext"><b>${esc(gd.title)}</b><div class="small muted">${esc(gd.subtitle)}</div>
        <div class="small">${st.games ? `${st.games} game${st.games > 1 ? "s" : ""} · ${r.win || 0}W ${r.loss || 0}L${r.draw ? ` ${r.draw}D` : ""} · ${st.avg_accuracy ?? "–"}%` : `<span class="muted">Not played recently</span>`}</div>
        ${dev ? `<div class="small muted">↪ ${dev.count}× you played ${esc(dev.move)}${esc(dev.played)} — plan: ${esc(dev.move)}${esc(dev.plan)}</div>` : ""}</div></a>`;
  }).join("");
  box.querySelectorAll(".mini").forEach((el) => Chessground(el, { fen: el.dataset.fen, orientation: el.dataset.orient, viewOnly: true, coordinates: false, drawable: { visible: false } }));
}

async function showGuide(id, startLine = 0) {
  app.innerHTML = `<p class="muted pad">Loading…</p>`;
  const token = S.token;
  const guides = await loadGuides().catch(() => []);
  if (!alive(token)) return;
  const gd = guides.find((x) => x.id === id);
  if (!gd) { app.innerHTML = `<p class="pad">Guide not found. <a href="#/">Back</a></p>`; return; }
  const st = (S.index.openings || []).find((o) => o.id === id) || { games: 0, deviations: [] };
  const me = gd.color;
  app.innerHTML = `
    <div class="gv">
      <div class="gv-top">
        <a href="#/openings" class="back" aria-label="All openings">‹</a>
        <div class="gv-title"><b>${esc(gd.title)}</b><span class="muted small">${esc(gd.subtitle)}</span></div>
      </div>
      <div class="gv-main">
        <div class="gv-left"><div class="gv-board"><div id="board"></div></div></div>
        <div class="gv-right">
          <div class="chips" id="chips">${gd.lines.map((l, i) => `<button class="chip" data-line="${i}">${store.lines[`${gd.id}/${l.id}`] ? "✓ " : ""}${esc(l.name)}</button>`).join("")}</div>
          <div class="gv-panel" id="panel"></div>
          <div class="gv-nav">
            <button id="first" aria-label="Start of line">⏮</button><button id="prev" aria-label="Back">◀</button><button id="next" aria-label="Forward">▶</button><button id="last" aria-label="End of line">⏭</button>
          </div>
        </div>
      </div>
    </div>`;
  ground = Chessground(document.getElementById("board"), {
    orientation: me, coordinates: true, animation: { duration: 200 },
    movable: { free: false, color: undefined, showDests: true }, drawable: { enabled: false, visible: true },
  });
  const panel = document.getElementById("panel");
  const chips = document.getElementById("chips");
  let li = startLine < gd.lines.length ? startLine : 0, step = 0, mode = "learn", feedback = "", hint = false, timer = null, counted = false;
  S.cleanup = () => clearTimeout(timer);
  const line = () => gd.lines[li].moves;
  const myTurnAt = (n) => (n % 2 === 0) === (me === "white"); // ply n (0-based) is White's when n even
  const label = (n) => `${Math.floor(n / 2) + 1}${n % 2 ? "..." : "."}`;
  const board = (n) => { const c = new Chess(); const ucis = []; for (const [san] of line().slice(0, n)) { const r = c.move(san); ucis.push(r.from + r.to); } return { c, ucis }; };
  const dests = (c) => { const d = new Map(); for (const mv of c.moves({ verbose: true })) { if (!d.has(mv.from)) d.set(mv.from, []); d.get(mv.from).push(mv.to); } return d; };

  function render() {
    clearTimeout(timer);
    const moves = line();
    const { c, ucis } = board(step);
    const last = ucis.length ? [ucis.at(-1).slice(0, 2), ucis.at(-1).slice(2, 4)] : undefined;
    const done = step >= moves.length;
    let shapes = [];
    const next = !done ? (() => { const t = new Chess(c.fen()); const r = t.move(moves[step][0]); return [r.from, r.to]; })() : null;
    if (mode === "practice" && done && !counted) { counted = true; store.lines[`${gd.id}/${gd.lines[li].id}`] = dayKey(); save(); tick("o"); }
    if (!done) counted = false;
    const practiceMyTurn = mode === "practice" && !done && myTurnAt(step);
    if (next && (mode === "learn" || hint)) shapes = [{ orig: next[0], dest: next[1], brush: mode === "learn" ? "blue" : "green" }];
    ground.set({
      fen: c.fen(), lastMove: last, turnColor: c.turn() === "w" ? "white" : "black",
      movable: { color: practiceMyTurn ? me : undefined, dests: practiceMyTurn ? dests(c) : new Map(), free: false,
        events: { after: (from, to) => onMove(from, to) } },
      drawable: { autoShapes: shapes },
    });
    const tabs = `<div class="tabs"><button data-mode="learn" class="${mode === "learn" ? "on" : ""}">📖 Learn</button><button data-mode="practice" class="${mode === "practice" ? "on" : ""}">🎯 Practice</button></div>`;
    let body = "";
    const prevNote = step > 0 ? `<p><b>${label(step - 1)} ${esc(moves[step - 1][0])}</b> <span class="who ${myTurnAt(step - 1) ? "you" : "opponent"}">${myTurnAt(step - 1) ? "You" : "Opp."}</span> ${esc(moves[step - 1][1])}</p>` : "";
    if (mode === "learn") {
      if (step === 0) {
        const devs = (st.deviations || []).map((d) => `<li><a href="#/g/${d.game_id}">${d.count}× ${esc(d.move)}${esc(d.played)}</a> — the plan is <b>${esc(d.move)}${esc(d.plan)}</b></li>`).join("");
        body = `<p>${esc(gd.intro)}</p>
          ${st.games ? `<p class="small muted">In your recent games: ${st.games} game${st.games > 1 ? "s" : ""}, ${st.avg_accuracy ?? "–"}% accuracy.</p>` : ""}
          ${devs ? `<p class="small" style="margin-bottom:2px"><b>Where you left the plan</b> (not always a mistake):</p><ul class="small devs">${devs}</ul>` : ""}
          <p class="muted small">Tap ▶ to step through <b>${esc(gd.lines[li].name)}</b>. The blue arrow shows the next move.</p>`;
      } else {
        body = prevNote + (done ? `<p class="why">✓ End of this line — now try <b>🎯 Practice</b> to play it yourself, or pick another line above.</p>` : "");
      }
    } else {
      if (done) body = `${prevNote}<p class="why">🎉 You played the whole line! Pick another line above, or ⏮ to go again.</p><a class="btn wide" href="#/play/${me}/${encodeURIComponent(c.fen())}">Play on against the computer</a>`;
      else if (practiceMyTurn) body = `${prevNote}<p><b>Your move (${label(step)})</b> — play the plan move on the board.</p>${feedback ? `<p class="c-mistake">${feedback}</p>` : ""}
        ${hint ? `<p class="small muted">Hint shown in green: ${esc(moves[step][0])} — ${esc(moves[step][1])}</p>` : `<button class="wide" data-hint>💡 Show me</button>`}`;
      else body = `${prevNote}<p class="muted">Your opponent is thinking…</p>`;
      if (!done && !practiceMyTurn) timer = setTimeout(() => { step++; feedback = ""; hint = false; render(); }, 700);
    }
    panel.innerHTML = tabs + body;
    panel.querySelectorAll("[data-mode]").forEach((b) => (b.onclick = () => { mode = b.dataset.mode; step = 0; feedback = ""; hint = false; render(); }));
    panel.querySelector("[data-hint]")?.addEventListener("click", () => { hint = true; render(); });
    chips.querySelectorAll(".chip").forEach((b) => b.classList.toggle("on", +b.dataset.line === li));
    document.getElementById("first").disabled = step === 0;
    document.getElementById("prev").disabled = step === 0;
    document.getElementById("next").disabled = done || mode === "practice";
    document.getElementById("last").disabled = done || mode === "practice";
  }
  function onMove(from, to) {
    const { c } = board(step);
    const want = c.move(line()[step][0]);
    if (want.from === from && want.to === to) { step++; feedback = ""; hint = false; }
    else feedback = "Not quite — that's not the plan move. Try again!";
    render();
  }
  const set = (n) => { step = Math.max(0, Math.min(line().length, n)); feedback = ""; hint = false; render(); };
  document.getElementById("first").onclick = () => set(0);
  document.getElementById("prev").onclick = () => {
    if (mode === "practice") { let n = step - 1; while (n > 0 && !myTurnAt(n)) n--; set(n); } else set(step - 1);
  };
  document.getElementById("next").onclick = () => set(step + 1);
  document.getElementById("last").onclick = () => set(line().length);
  chips.querySelectorAll(".chip").forEach((b) => (b.onclick = () => { li = +b.dataset.line; step = 0; feedback = ""; hint = false; render(); }));
  S.keyHandler = (e) => { if (e.key === "ArrowLeft") document.getElementById("prev").click(); if (e.key === "ArrowRight" && mode === "learn") set(step + 1); };
  render();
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
async function showGame(id, atPly) {
  const token = S.token;
  app.innerHTML = `<p class="muted pad">Loading game…</p>`;
  let g;
  try { g = await load(`data/games/${id}.json`); } catch { if (alive(token)) app.innerHTML = `<p class="pad">Game not found. <a href="#/games">Back</a></p>`; return; }
  const cards = await load("data/mistakes.json").catch(() => []);
  if (!alive(token)) return;
  const mv = g.moves;
  const kms = g.key_moments;
  const [letter, cls] = RES[g.player_result] || ["?", "draw"];
  const moveNo = (ply) => `${Math.ceil(ply / 2)}${ply % 2 ? "." : "…"}`;
  app.innerHTML = `
    <div class="gv">
      <div class="gv-top">
        <a href="#/games" class="back" aria-label="All games">‹</a>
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
      <div class="row">${km.better_story?.steps?.length ? `<button class="primary" data-open="better">▶ Why ${esc(km.best_san)}?</button>` : ""}
      ${cards.some((c) => c.id === `${id}-${km.ply}`) ? `<a class="btn" href="#/t/card/${id}-${km.ply}">🎯 Try it yourself</a>` : ""}</div>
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
  S.keyHandler = (e) => { if (e.key === "ArrowLeft") go(-1); if (e.key === "ArrowRight") go(1); if (e.key === "ArrowUp") jumpKm(-1); if (e.key === "ArrowDown") jumpKm(1); };
  const svg = app.querySelector(".graph");
  svg.addEventListener("pointerdown", (e) => {
    const r = svg.getBoundingClientRect();
    line = null; k = Math.round(((e.clientX - r.left) / r.width) * (mv.length - 1)); render();
  });
  // Open at the biggest mistake if there is one.
  const worst = kms.slice().sort((a, b) => b.drop - a.drop)[0];
  k = atPly && atPly <= mv.length ? atPly - 1 : worst ? worst.ply - 1 : 0;
  render();
}

window.addEventListener("hashchange", route);
document.addEventListener("keydown", (e) => S.keyHandler?.(e));
// Coming back to an open tab after a game: fetch the latest reviews (only on list pages, never mid-exercise).
document.addEventListener("visibilitychange", () => {
  if (document.hidden || Date.now() - loadedAt < 5 * 60000 || document.body.classList.contains("gamemode")) return;
  reloadData();
});
route();
