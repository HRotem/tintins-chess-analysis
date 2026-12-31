// The trainer: your own mistakes (spaced repetition) and puzzles chosen for your weak spots.
import { Chess, GOAL, PUZZLES, S, THEMES, alive, app, arrow, boardScreen, dueCards, esc, grade, isDue, load, MASTERED, playUci,
  plural, save, setBoard, sideName, store, themeLabel, tick, toSq, today, uciOf, weaknesses } from "./common.js";
import { evaluate, warmUp } from "./engine.js";

const GOOD_ENOUGH = 7; // a move within this many winning-chance points of the best also counts

/** Which puzzle themes suit this player: from the weaknesses in recent games, most frequent first. */
export function puzzleThemes() {
  const list = weaknesses(S.index.games.slice(0, 20)).map(([t]) => THEMES[t]?.puzzle).filter(Boolean);
  return [...new Set([...list, "mateIn1", "hangingPiece", "fork"])].slice(0, 3);
}

// ---------------------------------------------------------------- practice hub
export async function showPractice() {
  const token = S.token;
  app.innerHTML = `<p class="muted pad">Loading…</p>`;
  const cards = await load("data/mistakes.json").catch(() => null);
  if (!alive(token)) return;
  if (!cards) { app.innerHTML = `<p class="pad">Couldn't load your practice positions. <a href="#/practice" onclick="location.reload()">Try again</a></p>`; return; }
  const due = dueCards(cards).length;
  const mastered = cards.filter((c) => (store.cards[c.id]?.box || 0) >= MASTERED).length;
  const byTheme = {};
  cards.forEach((c) => (byTheme[c.theme] = (byTheme[c.theme] || 0) + 1));
  const mine = puzzleThemes();
  const pz = store.puzzle;
  app.innerHTML = `
    <section class="card"><h2>🎯 Your own mistakes</h2>
      <p class="small muted">Real positions from your games. Find the move you missed; the ones you get wrong come back sooner.</p>
      <div class="bar" role="img" aria-label="${mastered} of ${cards.length} mastered"><i style="width:${cards.length ? (100 * mastered) / cards.length : 0}%"></i></div>
      <p class="small">${plural(due, "position")} ready · ${mastered} of ${cards.length} mastered</p>
      ${due ? `<a class="btn primary wide" href="#/t/mistakes">Start practising</a>` : `<p class="why">✓ Nothing to review right now. New positions arrive with your next games.</p>`}
      <div class="wrap">${Object.entries(byTheme).sort((a, b) => (a[0] === "default") - (b[0] === "default") || b[1] - a[1]).map(([t, n]) => `<a class="pill" href="#/t/mistakes/${esc(t)}">${esc(themeLabel(t))} <b>${n}</b></a>`).join("")}</div>
    </section>
    <section class="card"><h2>🧩 Puzzles for you</h2>
      <p class="small muted">Chosen from what goes wrong in your games: ${mine.map((t) => PUZZLES[t][0].toLowerCase()).join(", ")}.</p>
      <p class="small">Puzzle level <b>${Math.round(pz.rating)}</b>${pz.n ? ` · ${pz.ok} of ${pz.n} solved first try` : ""}</p>
      <a class="btn primary wide" href="#/t/puzzles">Solve puzzles</a>
      <div class="wrap">${Object.entries(PUZZLES).map(([t, [name]]) => `<a class="pill" href="#/t/puzzles/${t}">${esc(name)}</a>`).join("")}</div>
    </section>
    <section class="card"><h2>♟ Play with a coach</h2>
      <p class="small muted">Play the computer. It warns you before a big mistake counts, and lets you take the move back.</p>
      <a class="btn primary wide" href="#/play">Play</a></section>
    <section class="card"><h2>📖 Openings</h2><p class="small muted">Learn the plan, then play it from memory.</p><a class="btn wide" href="#/openings">Choose an opening</a></section>`;
}

/** Why the best move is better; falls back to the comparison when there's no specific reason. */
const reason = (card) => {
  const text = (card.better || "").replace(/ Example line: .*$/, "");
  return !text || /was the better move\.$/.test(text) ? card.why_better : text;
};
const NAV = `<button id="hint">💡 Hint</button><button id="show">Show answer</button><button id="skip">Next ▶</button>`;
const $ = (id) => document.getElementById(id);

/** What the opponent does to a wrong move, in words and as an arrow. */
function refute(after, ev) {
  if (!ev?.reply) return { text: "", shapes: [] };
  const c = new Chess(after.fen());
  const m = playUci(c, ev.reply);
  if (!m) return { text: "", shapes: [] };
  const names = { p: "pawn", n: "knight", b: "bishop", r: "rook", q: "queen" };
  const extra = c.isCheckmate() ? " — checkmate" : m.captured ? `, taking your ${names[m.captured]}` : m.san.includes("+") ? ", with check" : "";
  return { text: `Your opponent's best answer is <b>${esc(m.san)}</b>${extra}.`, shapes: [arrow(ev.reply, "red")] };
}

// ---------------------------------------------------------------- own mistakes
export async function trainMistakes(arg, single) {
  const token = S.token;
  app.innerHTML = `<p class="muted pad">Loading…</p>`;
  const all = await load("data/mistakes.json").catch(() => []);
  if (!alive(token)) return;
  let queue = single ? all.filter((c) => c.id === arg) : arg ? all.filter((c) => c.theme === arg) : dueCards(all);
  if (arg && !single) queue = [...queue.filter((c) => isDue(c.id)), ...queue.filter((c) => !isDue(c.id))];
  if (!queue.length) { document.body.classList.remove("gamemode"); app.innerHTML = `<section class="card"><h2>✓ All done</h2><p>Nothing to practise here right now.</p><a class="btn wide" href="#/practice">Back to practice</a></section>`; return; }
  warmUp();
  const ui = boardScreen({ back: "#/practice", title: single ? "Try it again" : arg ? themeLabel(arg) : "Your own mistakes", orientation: queue[0].color, nav: NAV });
  let pos = 0, card, c, state, first, hinted, before, run = 0, done = 0, right = 0;

  function open() {
    if (pos >= queue.length) return finish();
    card = queue[pos];
    run++;
    first = true; hinted = false;
    c = new Chess(card.fen_before);
    ui.ground.set({ orientation: card.color });
    ui.sub.textContent = `vs ${card.opponent} · ${pos + 1}/${queue.length}`;
    // Start judging the position while the player thinks.
    before = evaluate(new Chess(card.fen_before)).catch(() => null);
    solve();
  }
  function solve(msg = "") {
    state = "solve";
    c = new Chess(card.fen_before);
    setBoard(ui.ground, c, { last: toSq(card.last_uci), onMove, shapes: hinted ? [{ orig: card.best_uci.slice(0, 2), brush: "green" }] : [] });
    ui.panel.innerHTML = `<div class="ph"><span class="badge ${card.cls}">${card.cls}</span><b>You played ${esc(card.label)}</b></div>
      <p>You're ${card.color === "white" ? "White" : "Black"}. <b>Find a better move</b> and play it on the board.</p>
      ${msg}${hinted ? `<p class="small muted">Hint: move the marked piece.</p>` : ""}`;
    buttons();
  }
  function buttons() {
    const solving = state === "solve";
    $("hint").disabled = !solving || hinted;
    $("show").disabled = state === "done" || state === "check";
    $("skip").textContent = state === "done" ? "Next ▶" : "Skip ▶";
    $("skip").classList.toggle("primary", state === "done");
  }
  async function onMove(from, to) {
    const mine = run;
    // Promote to a queen unless the answer is an under-promotion on the same squares.
    const promo = card.best_uci.startsWith(from + to) ? card.best_uci : from + to;
    const m = playUci(c, promo);
    if (!m) return solve();
    if (uciOf(m) === card.best_uci) return solved(m, true);
    if (c.isCheckmate()) return solved(m, false);
    state = "check";
    setBoard(ui.ground, c, { last: [from, to] });
    ui.panel.innerHTML = `<p class="muted">Checking ${esc(m.san)}…</p>`;
    buttons();
    const [b, a] = await Promise.all([before, evaluate(c).catch(() => null)]);
    if (!alive(token) || mine !== run) return;
    const same = uciOf(m) === card.move_uci;
    if (!same && a && b && b.win - (100 - a.win) <= GOOD_ENOUGH) return solved(m, false);
    if (first) { first = false; }
    const r = refute(c, a);
    state = "wrong";
    setBoard(ui.ground, c, { last: [from, to], shapes: r.shapes });
    ui.panel.innerHTML = `<p class="c-blunder"><b>${same ? `${esc(m.san)} is the move from the game.` : `${esc(m.san)} isn't the move.`}</b></p>
      <p>${a ? r.text : "The engine couldn't load, so only the best move is accepted."}</p><button class="primary wide" id="again">Try again</button>`;
    $("again").onclick = () => solve();
    buttons();
  }
  function solved(m, best) {
    const ok = first && !hinted;
    end(ok, `<p class="c-good"><b>✓ ${esc(m.san)}${best ? " — that's the best move!" : c.isCheckmate() ? " — checkmate!" : ` also works. The engine's first choice was ${esc(card.best_san)}.`}</b></p>`, m);
  }
  function end(ok, head, m) {
    run++;
    state = "done"; done++; if (ok) right++;
    const days = grade(card.id, ok);
    tick("m");
    if (!ok && !single && !queue.slice(pos + 1).includes(card)) queue.push(card); // once more before the session ends
    setBoard(ui.ground, c, { last: [m.from, m.to] });
    ui.panel.innerHTML = `${head}
      <p>${esc(reason(card))}</p>
      <p>❌ ${esc(card.label)}: ${esc(card.what)}</p><p class="tip">💡 ${esc(card.tip)}</p>
      <p class="small muted">${ok ? `You'll see this again in ${plural(days, "day")}.` : "This one comes back soon."}</p>
      <div class="row"><a class="btn" href="#/g/${card.game}/${card.ply}">See it in the game</a><a class="btn" href="#/play/${card.color}/${encodeURIComponent(c.fen())}">Play on from here</a></div>`;
    buttons();
  }
  function reveal() {
    c = new Chess(card.fen_before);
    const m = playUci(c, card.best_uci);
    end(false, `<p><b>The best move is ${esc(card.best_san)}.</b></p>`, m);
  }
  function finish() {
    state = "over"; run++;
    ui.panel.innerHTML = `<h2>Session finished 🎉</h2><p>${right} of ${done} found on the first try.</p><p class="small muted">Today: ${today().m || 0} of ${GOAL.m} positions.</p>
      <a class="btn primary wide" href="#/">Back to today's plan</a><a class="btn wide" href="#/practice">More practice</a>`;
    for (const id of ["hint", "show", "skip"]) $(id).disabled = true;
  }
  $("hint").onclick = () => { hinted = true; solve(); };
  $("show").onclick = reveal;
  $("skip").onclick = () => { pos++; open(); };
  S.keyHandler = (e) => { if (e.key === "ArrowRight" && state === "done") $("skip").click(); };
  open();
}

// ---------------------------------------------------------------- puzzles
export async function trainPuzzles(theme) {
  const token = S.token;
  app.innerHTML = `<p class="muted pad">Loading…</p>`;
  const all = await load("data/puzzles.json").catch(() => []);
  if (!alive(token)) return;
  const themes = PUZZLES[theme] ? [theme] : puzzleThemes();
  if (!all.length) { document.body.classList.remove("gamemode"); app.innerHTML = `<p class="pad">Couldn't load the puzzles. <a href="#/practice">Back</a></p>`; return; }
  warmUp();
  const ui = boardScreen({ back: "#/practice", title: PUZZLES[theme]?.[0] || "Puzzles for you", orientation: "white", nav: NAV });
  const P = store.puzzle;
  let p, c, i, me, first, hinted, state, t, run = 0, count = 0, timer = null, delta = 0;
  S.cleanup = () => clearTimeout(timer);

  /** An unseen puzzle close to the player's level; when all are seen, the ones seen longest ago. */
  function pick() {
    t = themes[count % themes.length];
    const pool = all.filter((x) => x.t.includes(t) && x.id !== p?.id);
    const fresh = pool.filter((x) => !P.seen[x.id]);
    const from = fresh.length ? fresh : pool.sort((a, b) => P.seen[a.id] - P.seen[b.id]).slice(0, 8);
    const near = from.slice().sort((a, b) => Math.abs(a.r - P.rating) - Math.abs(b.r - P.rating)).slice(0, 6);
    return near[Math.floor(Math.random() * near.length)];
  }
  function open() {
    clearTimeout(timer);
    run++; count++;
    p = pick(); first = true; hinted = false; i = 0;
    c = new Chess(p.fen);
    me = c.turn() === "w" ? "black" : "white"; // the first move is the opponent's
    ui.ground.set({ orientation: me });
    state = "wait";
    setBoard(ui.ground, c);
    ui.sub.textContent = `Your level ${Math.round(P.rating)}`;
    ui.panel.innerHTML = `<p class="muted">Watch your opponent's move…</p>`;
    buttons();
    timer = setTimeout(opponent, 600);
  }
  function opponent() { const m = playUci(c, p.moves[i++]); solve([m.from, m.to]); }
  let lastSq;
  function solve(last) {
    if (last) lastSq = last;
    state = "solve";
    setBoard(ui.ground, c, { last: lastSq, onMove, shapes: hinted ? [{ orig: p.moves[i].slice(0, 2), brush: "green" }] : [] });
    ui.panel.innerHTML = `<p><b>${me === "white" ? "White" : "Black"} to move.</b> ${i > 1 ? "Good! Keep going." : "Find the best move."}</p>
      <p class="tip">${esc(PUZZLES[t][1])}</p>${hinted ? `<p class="small muted">Hint: move the marked piece.</p>` : ""}`;
    buttons();
  }
  function buttons() {
    $("hint").disabled = state !== "solve" || hinted;
    $("show").disabled = !["solve", "wrong"].includes(state);
    $("skip").textContent = state === "done" ? "Next ▶" : "Skip ▶";
    $("skip").classList.toggle("primary", state === "done");
  }
  /** The first try decides the rating change (Elo against the puzzle's rating). */
  function rate(ok) {
    const expect = 1 / (1 + 10 ** ((p.r - P.rating) / 400));
    delta = Math.round((P.n < 15 ? 40 : 20) * ((ok ? 1 : 0) - expect));
    P.rating = Math.max(300, P.rating + delta);
    P.n++; if (ok) P.ok++;
    P.seen[p.id] = Date.now();
    save();
  }
  async function onMove(from, to) {
    const mine = run, want = p.moves[i];
    const prev = c.fen();
    const m = playUci(c, want.startsWith(from + to) ? want : from + to);
    if (!m) return solve();
    if (uciOf(m) === want || c.isCheckmate()) {
      i++;
      if (c.isCheckmate() || i >= p.moves.length) { if (first) rate(true); return end(m, true); }
      hinted = false;
      state = "wait";
      setBoard(ui.ground, c, { last: [from, to] });
      buttons();
      timer = setTimeout(opponent, 500);
      return;
    }
    if (first) { first = false; rate(false); }
    state = "wrong";
    const after = c;
    c = new Chess(prev);
    setBoard(ui.ground, after, { last: [from, to] });
    ui.panel.innerHTML = `<p class="c-blunder"><b>${esc(m.san)} isn't it.</b></p><p id="why"></p><button class="primary wide" id="again">Try again</button>`;
    $("again").onclick = () => solve();
    buttons();
    const ev = await evaluate(after, { depth: 12, movetime: 600 }).catch(() => null);
    if (!alive(token) || mine !== run || state !== "wrong") return;
    const r = refute(after, ev);
    setBoard(ui.ground, after, { last: [from, to], shapes: r.shapes });
    if ($("why")) $("why").innerHTML = r.text;
  }
  function end(m, solvedIt) {
    run++; state = "done";
    tick("p");
    setBoard(ui.ground, c, { last: [m.from, m.to] });
    ui.sub.textContent = `Your level ${Math.round(P.rating)} (${delta >= 0 ? "+" : "−"}${Math.abs(delta)})`;
    ui.panel.innerHTML = `<p class="${solvedIt ? "c-good" : ""}"><b>${solvedIt ? (first ? "✓ Solved on the first try!" : "✓ Solved.") : "That was the solution."}</b></p>
      <p>${esc(PUZZLES[t][0])}: ${esc(PUZZLES[t][1])}</p>
      <p class="small muted">Today: ${today().p || 0} of ${GOAL.p} puzzles · <a href="https://lichess.org/training/${esc(p.id)}" target="_blank" rel="noopener">puzzle ${p.r} on Lichess ↗</a></p>`;
    buttons();
  }
  function reveal() {
    if (first) { first = false; rate(false); }
    state = "wait"; buttons();
    ui.panel.innerHTML = `<p class="muted">Playing the solution…</p>`;
    const step = () => {
      const m = playUci(c, p.moves[i++]);
      if (i >= p.moves.length) return end(m, false);
      setBoard(ui.ground, c, { last: [m.from, m.to] });
      timer = setTimeout(step, 900);
    };
    step();
  }
  $("hint").onclick = () => { hinted = true; if (first) { first = false; rate(false); } solve(); };
  $("show").onclick = reveal;
  $("skip").onclick = open;
  S.keyHandler = (e) => { if (e.key === "ArrowRight" && state === "done") open(); };
  open();
}
