// Stockfish in the browser (single-threaded lite build), loaded only when a page first needs it.
let worker = null;
let queue = Promise.resolve();

function start() {
  if (worker) return worker;
  worker = new Promise((resolve, reject) => {
    const w = new Worker("vendor/stockfish/stockfish-19-lite-single.js");
    const t = setTimeout(() => reject(new Error("engine load timeout")), 30000);
    w.onerror = () => { clearTimeout(t); reject(new Error("engine failed")); };
    w.onmessage = (e) => { if (String(e.data).startsWith("uciok")) { clearTimeout(t); resolve(w); } };
    w.postMessage("uci");
  });
  worker.catch(() => { worker = null; });
  return worker;
}
/** Begin downloading the engine early, so the first check feels instant. */
export const warmUp = () => { start().catch(() => {}); };

async function run(fen, { depth, movetime, multipv }) {
  const w = await start();
  return new Promise((resolve, reject) => {
    const lines = [];
    const t = setTimeout(() => { w.terminate(); worker = null; reject(new Error("engine timeout")); }, 20000);
    w.onmessage = (e) => {
      const s = String(e.data);
      if (s.startsWith("info") && s.includes(" pv ") && !/bound/.test(s)) {
        const i = +(s.match(/ multipv (\d+)/)?.[1] || 1) - 1;
        const [, kind, val] = s.match(/ score (cp|mate) (-?\d+)/) || [];
        if (kind) lines[i] = { cp: kind === "cp" ? +val : (+val > 0 ? 10000 : -10000) - +val, mate: kind === "mate" ? +val : null, pv: s.split(" pv ")[1].trim().split(/\s+/) };
      } else if (s.startsWith("bestmove")) {
        clearTimeout(t);
        const found = lines.filter(Boolean);
        found.length ? resolve(found) : reject(new Error("no analysis"));
      }
    };
    w.postMessage(`setoption name MultiPV value ${multipv}`);
    w.postMessage(`position fen ${fen}`);
    w.postMessage(`go depth ${depth} movetime ${movetime}`);
  });
}

/** Best lines for the side to move, one search at a time: [{cp, mate, pv}], best first. */
export function analyse(fen, opts = {}) {
  const job = queue.then(() => run(fen, { depth: 14, movetime: 900, multipv: 1, ...opts }));
  queue = job.catch(() => {});
  return job;
}

/** Winning chances (0-100) for the side to move, the same curve the game reviews use. */
export const winPct = (cp) => 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * Math.max(-10000, Math.min(10000, cp)))) - 1);

/** Score a position (chess.js object) from its side to move: {win, reply}. Handles finished games. */
export async function evaluate(c, opts) {
  if (c.isCheckmate()) return { win: 0, reply: null };
  if (c.isGameOver()) return { win: 50, reply: null };
  const [best] = await analyse(c.fen(), opts);
  return { win: winPct(best.cp), reply: best.pv[0], mate: best.mate };
}
