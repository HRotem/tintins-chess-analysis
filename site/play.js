// Play the computer with a coach: big mistakes are flagged before they count.
import { Chess, S, alive, app, arrow, boardScreen, esc, playUci, save, setBoard, sideName, store, toSq, uciOf } from "./common.js";
import { analyse, evaluate, warmUp } from "./engine.js";

const LEVELS = {
  easy: { name: "Easy", note: "makes plenty of mistakes", noise: 260, random: 0.18 },
  medium: { name: "Medium", note: "plays sensible moves, slips sometimes", noise: 110, random: 0.04 },
  hard: { name: "Hard", note: "rarely goes wrong", noise: 25, random: 0 },
};
const WARN = 12; // winning-chance points lost before the coach speaks up
const START = new Chess().fen();
const $ = (id) => document.getElementById(id);

export function showPlaySetup() {
  const saved = store.play;
  app.innerHTML = `<section class="card"><h2>♟ Play with a coach</h2>
    ${saved ? `<a class="btn primary wide" href="#/play/resume">Continue your game</a><hr>` : ""}
    <p class="small muted">How strong should the computer be?</p>
    <div class="wrap" id="levels">${Object.entries(LEVELS).map(([k, l]) => `<button class="pill ${store.level === k ? "on" : ""}" data-level="${k}" aria-pressed="${store.level === k}">${l.name}</button>`).join("")}</div>
    <p class="small" id="lnote">${LEVELS[store.level].name}: ${LEVELS[store.level].note}.</p>
    <div class="row"><a class="btn" href="#/play/white">♔ Play White</a><a class="btn" href="#/play/black">♚ Play Black</a></div></section>`;
  app.querySelectorAll("[data-level]").forEach((b) => (b.onclick = () => { store.level = b.dataset.level; save(); showPlaySetup(); }));
}

const gauss = () => Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());

async function botMove(c, level) {
  const legal = c.moves({ verbose: true });
  if (legal.length === 1 || Math.random() < level.random) return uciOf(legal[Math.floor(Math.random() * legal.length)]);
  const lines = await analyse(c.fen(), { depth: 9, movetime: 500, multipv: Math.min(12, legal.length) });
  const clip = (x) => Math.max(-1500, Math.min(1500, x));
  return lines.map((l) => ({ uci: l.pv[0], s: clip(l.cp) + gauss() * level.noise })).sort((a, b) => b.s - a.s)[0].uci;
}

export function showPlay(color, fen) {
  const token = S.token;
  let g; // {start, color, level, moves:[uci]} — saved after every move, so a refresh loses nothing
  if (color === "resume") {
    if (!store.play) { location.replace("#/play"); return; }
    g = store.play;
  } else {
    let start = START;
    if (fen) { try { start = new Chess(decodeURIComponent(fen)).fen(); } catch { /* bad link: normal game */ } }
    g = { start, color: color === "black" ? "black" : "white", level: store.level, moves: [] };
  }
  const level = LEVELS[g.level] || LEVELS.easy;
  warmUp();
  const ui = boardScreen({ back: "#/practice", title: `You vs computer (${level.name})`, orientation: g.color,
    nav: `<button id="undo">↩ Take back</button><button id="hint">💡 Hint</button><button id="new">New game</button>` });
  ui.sub.textContent = `You're ${g.color === "white" ? "White" : "Black"}`;
  let c, before = null, run = 0, busy = false;

  const last = () => toSq(g.moves.at(-1));
  const rebuild = () => { c = new Chess(g.start); for (const u of g.moves) playUci(c, u); };
  const persist = () => { store.play = g.moves.length && !c.isGameOver() ? g : null; save(); };
  const myTurn = () => sideName(c.turn()) === g.color;
  const lastMine = () => { // index of my last move in g.moves, or -1
    const firstMine = sideName(new Chess(g.start).turn()) === g.color ? 0 : 1;
    for (let i = g.moves.length - 1; i >= 0; i--) if (i % 2 === firstMine) return i;
    return -1;
  };
  function buttons() {
    $("undo").disabled = busy || lastMine() < 0;
    $("hint").disabled = busy || !myTurn() || c.isGameOver();
  }
  function turn(msg = "") {
    run++;
    const mine = run;
    rebuild(); persist();
    if (c.isGameOver()) return over();
    if (!myTurn()) return bot(msg);
    busy = false;
    setBoard(ui.ground, c, { last: last(), onMove });
    ui.panel.innerHTML = `${msg}<p><b>Your move.</b>${c.isCheck() ? " You're in check!" : ""}</p>
      <p class="tip">Before you move: what does my opponent threaten? Is the square I'm going to safe?</p>`;
    buttons();
    before = evaluate(new Chess(c.fen()), { depth: 13, movetime: 700 }).catch(() => null);
  }
  async function bot(msg) {
    const mine = run;
    busy = true;
    setBoard(ui.ground, c, { last: last() });
    ui.panel.innerHTML = `${msg}<p class="muted">The computer is thinking…</p>`;
    buttons();
    const wait = new Promise((r) => setTimeout(r, 500));
    let uci;
    try { uci = await botMove(c, level); } catch { uci = null; }
    await wait;
    if (!alive(token) || mine !== run) return;
    if (!uci) {
      busy = false;
      ui.panel.innerHTML = `<p>The chess engine didn't load. Check your connection.</p><button class="primary wide" id="retry">Try again</button>`;
      $("retry").onclick = () => turn();
      return buttons();
    }
    const m = playUci(new Chess(c.fen()), uci);
    g.moves.push(uci);
    turn(`<p>The computer played <b>${esc(m.san)}</b>.</p>`);
  }
  async function onMove(from, to) {
    const mine = ++run;
    const m = playUci(c, from + to);
    if (!m) return turn();
    g.moves.push(uciOf(m));
    if (c.isGameOver()) return turn();
    busy = true;
    setBoard(ui.ground, c, { last: [from, to] });
    ui.panel.innerHTML = `<p class="muted">The coach is checking ${esc(m.san)}…</p>`;
    buttons();
    const [b, a] = await Promise.all([before, evaluate(c, { depth: 13, movetime: 600 }).catch(() => null)]);
    if (!alive(token) || mine !== run) return;
    const lost = a && b ? b.win - (100 - a.win) : 0;
    if (lost < WARN) return turn();
    busy = false;
    const reply = playUci(new Chess(c.fen()), a.reply);
    setBoard(ui.ground, c, { last: [from, to], shapes: [arrow(a.reply, "red")] });
    ui.panel.innerHTML = `<p class="c-blunder"><b>⚠ Careful: ${esc(m.san)} costs you a lot.</b></p>
      <p>The computer can answer <b>${esc(reply.san)}</b>. Your winning chances would go from ${Math.round(b.win)}% to ${Math.round(100 - a.win)}%.</p>
      <div class="row"><button class="primary" id="tb">↩ Take it back</button><button id="keep">Play it anyway</button></div>`;
    $("tb").onclick = () => { g.moves.pop(); turn(); };
    $("keep").onclick = () => turn();
    buttons();
  }
  function over() {
    busy = false;
    setBoard(ui.ground, c, { last: last() });
    const text = c.isCheckmate() ? (myTurn() ? "Checkmate — the computer won this one." : "Checkmate — you won! 🎉")
      : c.isStalemate() ? "Stalemate: no legal move and no check, so it's a draw." : "It's a draw.";
    ui.panel.innerHTML = `<h2>${text}</h2><p class="muted">Take back your last move to try something else, or start a new game.</p>`;
    buttons();
  }
  $("undo").onclick = () => { g.moves.length = lastMine(); turn(); };
  $("hint").onclick = async () => {
    const mine = run;
    const b = await before;
    if (!alive(token) || mine !== run || !b?.reply) return;
    setBoard(ui.ground, c, { last: last(), onMove, shapes: [arrow(b.reply, "green")] });
  };
  $("new").onclick = () => { store.play = null; save(); location.hash = "#/play"; };
  turn();
}
