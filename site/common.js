// Shared helpers: data loading, saved progress (localStorage), and small chess utilities.
import { Chessground } from "./vendor/chessground.min.js";
import { Chess } from "./vendor/chess.min.js";

export const app = document.getElementById("app");
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
export const getJSON = (u) => fetch(u, { cache: "no-cache" }).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); });
export const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
export const fmtDate = (d) => (d || "").replaceAll(".", "-");

/** Current page state. `token` changes on every navigation, so late async work can notice and stop. */
export const S = { index: null, keyHandler: null, cleanup: null, token: 0 };
export const alive = (token) => token === S.token;

const cache = {};
/** Load a data file once per visit. */
export const load = (u) => (cache[u] ||= getJSON(u).catch((e) => { delete cache[u]; throw e; }));
export const clearCache = () => { for (const k of Object.keys(cache)) delete cache[k]; };

// ---------------------------------------------------------------- themes
export const THEMES = {
  hung_piece: { label: "Moving a piece where it can be taken", puzzle: "hangingPiece" },
  left_hanging: { label: "Leaving a piece unprotected", puzzle: "hangingPiece" },
  ignored_threat: { label: "Missing that a piece is attacked", puzzle: "hangingPiece" },
  lost_material: { label: "Losing a piece to a simple capture", puzzle: "hangingPiece" },
  allowed_fork: { label: "Walking into forks", puzzle: "fork" },
  missed_mate: { label: "Missing a checkmate", puzzle: "mateIn1" },
  allowed_mate: { label: "Allowing checkmate in one", puzzle: "mateIn1" },
  missed_capture: { label: "Missing a free piece", puzzle: "hangingPiece" },
  missed_fork: { label: "Missing a fork", puzzle: "fork" },
  back_rank: { label: "Back-rank checkmates", puzzle: "backRankMate" },
  default: { label: "Other mistakes", puzzle: "mateIn1" },
};
export const themeLabel = (t) => (THEMES[t] || THEMES.default).label;
export const PUZZLES = {
  mateIn1: ["Checkmate in 1", "Look at every check. Can the king escape, can the check be blocked, can the checking piece be taken? If not, it's mate."],
  hangingPiece: ["Free pieces", "Before every move, ask which enemy pieces nobody protects. Take them for free."],
  fork: ["Forks", "One piece attacks two things at once. Look for knight jumps and queen checks that also hit a loose piece."],
  backRankMate: ["Back-rank mate", "A king stuck behind its own pawns can be mated by a rook or queen on the last row."],
  mateIn2: ["Checkmate in 2", "Start with checks. Force the king somewhere it has no way out."],
  pin: ["Pins", "A piece that can't move because something more valuable is behind it can't defend anything either."],
  skewer: ["Skewers", "Attack a valuable piece; when it moves away, take the one behind it."],
  discoveredAttack: ["Discovered attacks", "Move one piece out of the way so the piece behind it attacks."],
  defensiveMove: ["Defending", "Find the one move that stops your opponent's threat."],
};

// ---------------------------------------------------------------- saved progress
const KEY = "chess-coach-v1";
const EMPTY = { cards: {}, days: {}, puzzle: { rating: 500, n: 0, ok: 0, seen: {} }, lines: {}, play: null, level: "easy" };
function readStore() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY)) || {};
    return { ...structuredClone(EMPTY), ...v, puzzle: { ...structuredClone(EMPTY.puzzle), ...(v.puzzle || {}) } };
  } catch { return structuredClone(EMPTY); }
}
export const store = readStore();
export const save = () => { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch { /* private mode: progress lasts for this visit */ } };

const DAY = 86400000;
const midnight = (d = new Date()) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
export const dayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const today = () => store.days[dayKey()] || { m: 0, p: 0, o: 0 };
/** Count one finished exercise today. kind: m = own mistake, p = puzzle, o = opening line. */
export function tick(kind) {
  const t = { ...today() };
  t[kind] = (t[kind] || 0) + 1;
  store.days[dayKey()] = t;
  save();
}
/** Days in a row with some training. Today not being done yet doesn't break the streak. */
export function streak() {
  let n = 0;
  const d = midnight();
  if (!store.days[dayKey(d)]) d.setDate(d.getDate() - 1);
  while (store.days[dayKey(d)]) { n++; d.setDate(d.getDate() - 1); }
  return n;
}

// Spaced repetition: every correct first try moves a position up a step and it comes back later.
const STEPS = [1, 3, 7, 16, 35]; // days
export const MASTERED = 3;
export function grade(id, ok) {
  const box = ok ? Math.min((store.cards[id]?.box ?? 0) + 1, STEPS.length) : 0;
  const due = midnight().getTime() + (ok ? STEPS[box - 1] : 1) * DAY;
  store.cards[id] = { box, due: dayKey(new Date(due + DAY / 2)) };
  save();
  return ok ? STEPS[box - 1] : 1;
}
export const isDue = (id) => !store.cards[id] || store.cards[id].due <= dayKey();
/** Positions to practise now: reviews that are due first, then new ones, costliest first. */
export function dueCards(cards) {
  const due = cards.filter((c) => isDue(c.id));
  const review = due.filter((c) => store.cards[c.id]);
  const fresh = due.filter((c) => !store.cards[c.id]).sort((a, b) => b.drop - a.drop);
  return [...review, ...fresh];
}

export const GOAL = { m: 5, p: 5, o: 1 };

/** Your most frequent named weakness: [theme, count] pairs, most frequent first. */
export function weaknesses(games) {
  const n = {};
  for (const g of games) for (const s of g.slips || []) if (s.t && s.t !== "default") n[s.t] = (n[s.t] || 0) + 1;
  return Object.entries(n).sort((a, b) => b[1] - a[1]);
}

// ---------------------------------------------------------------- board
export const sideName = (c) => (c === "w" || c === "white" ? "white" : "black");
export const toSq = (u) => (u ? [u.slice(0, 2), u.slice(2, 4)] : undefined);
export function dests(c) {
  const d = new Map();
  for (const m of c.moves({ verbose: true })) { if (!d.has(m.from)) d.set(m.from, []); d.get(m.from).push(m.to); }
  return d;
}
/** Play a UCI move. Returns the move object, or null when it isn't legal. */
export function playUci(c, uci) {
  try { return c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || "q" }); } catch { return null; }
}
export const uciOf = (m) => m.from + m.to + (m.promotion || "");
export const arrow = (uci, brush) => ({ orig: uci.slice(0, 2), dest: uci.slice(2, 4), brush });

/** The one-screen board layout used by the trainer and by games against the computer. */
export function boardScreen({ back, title, orientation, nav }) {
  app.innerHTML = `
    <div class="gv">
      <div class="gv-top"><a href="${back}" class="back" aria-label="Back">‹</a>
        <div class="gv-title"><b>${esc(title)}</b><span class="muted small" id="sub"></span></div></div>
      <div class="gv-main">
        <div class="gv-left"><div class="gv-board"><div id="board"></div></div></div>
        <div class="gv-right"><div class="gv-panel" id="panel" aria-live="polite"></div>
          <div class="gv-nav">${nav}</div></div>
      </div>
    </div>`;
  const ground = Chessground(document.getElementById("board"), {
    orientation, coordinates: true, animation: { duration: 200 }, drawable: { enabled: false, visible: true },
    movable: { free: false, color: undefined, showDests: true },
  });
  return { ground, panel: document.getElementById("panel"), sub: document.getElementById("sub") };
}
/** Show a position; `onMove` makes the side to move movable. */
export function setBoard(ground, c, { last, shapes = [], onMove } = {}) {
  ground.set({
    fen: c.fen(), lastMove: last, check: c.isCheck(), turnColor: sideName(c.turn()), selected: undefined,
    movable: { color: onMove ? sideName(c.turn()) : undefined, dests: onMove ? dests(c) : new Map(), events: { after: onMove || (() => {}) } },
    drawable: { autoShapes: shapes },
  });
}
export { Chess, Chessground };
