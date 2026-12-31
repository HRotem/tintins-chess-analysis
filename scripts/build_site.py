#!/usr/bin/env python3
"""Build the static "coach" website: latest Chess.com games + plain-English reviews.

Fetches the user's most recent games, analyses only games not already in the cache (Stockfish),
and writes a static site (HTML/JS from ``site/`` + JSON data) that GitHub Pages can serve.

    uv run python scripts/build_site.py --user Rotemtoem --max 20 --out _site --cache .site-cache

The cache dir keeps one JSON per analysed game, so re-runs are cheap and the coach's profile
grows over time. In CI it is persisted with actions/cache.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import shutil
import sys
from collections import Counter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCHEMA = 3


def _parse_args() -> argparse.Namespace:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--user", default=os.environ.get("CHESS_CHESSCOM_USERNAME", "Rotemtoem"))
    ap.add_argument("--max", type=int, default=20, help="how many recent games to fetch")
    ap.add_argument("--out", default=os.path.join(ROOT, "_site"))
    ap.add_argument("--cache", default=os.path.join(ROOT, ".site-cache"))
    ap.add_argument("--keep", type=int, default=150, help="max games listed on the site")
    return ap.parse_args()


def analyse_one(summary, user: str, data_dir: str) -> dict:
    from server.core import game_analysis, history
    from server.core.plain_coach import compare_lines, explain, narrate_line, soften_summary

    sess = game_analysis.analyze_game(summary.pgn, player=user)
    rec = history.build_game_record(sess, data_dir=data_dir)
    tl = sess.timeline
    moves = []
    for k, node in enumerate(tl):
        moves.append(
            {
                "fen": node["fen"],
                "win": node.get("win_white"),
                "san": node.get("move_san"),
                "uci": node.get("move_uci"),
                "best_uci": node.get("best_uci"),
                "best_san": node.get("best_san"),
                "mine": node.get("is_my_move"),
                "cls": node.get("classification"),
                "mi": node.get("mistake_index"),
            }
        )
    key_moments = []
    rec_by_ply = {m["ply"]: m for m in rec["mistakes"]}
    for i, m in enumerate(sess.mistakes):
        reply = tl[m.ply].get("best_uci") if m.ply < len(tl) else None
        ex = explain(
            m.fen_before,
            m.move_uci,
            m.best_line_uci,
            reply,
            motifs=rec_by_ply.get(m.ply, {}).get("motifs"),
            move_number=m.move_number,
            win_before=m.win_before,
            win_after=m.win_after,
            classification=str(m.classification),
        )
        better_story = narrate_line(m.fen_before, m.best_line_uci, sess.player)
        played_story = narrate_line(m.fen_before, [m.move_uci] + list(m.followup_uci), sess.player)
        why = compare_lines(m.best_move_san, m.move_san, better_story, played_story, m.win_before, m.win_after)
        better_story = soften_summary(better_story, played_story)
        key_moments.append(
            {
                "better_story": better_story,
                "played_story": played_story,
                "why_better": why,
                "index": i,
                "ply": m.ply,
                "label": f"{m.move_number}{'.' if m.color == 'white' else '...'}{m.move_san}",
                "cls": str(m.classification),
                "drop": round(m.win_swing, 1),
                "best_san": m.best_move_san,
                "best_line_uci": m.best_line_uci[:10],
                "best_line_san": m.best_line_san[:8],
                "move_uci": m.move_uci,
                "fen_before": m.fen_before,
                "phase": rec_by_ply.get(m.ply, {}).get("phase"),
                "motifs": rec_by_ply.get(m.ply, {}).get("motifs", []),
                **ex,
            }
        )
    try:
        summary_text = history.coach_summary(sess, data_dir=data_dir)
    except Exception:  # noqa: BLE001 - the blurb is optional
        summary_text = None
    rec.update(
        {
            "site_schema": SCHEMA,
            "id": summary.game_id,
            "url": summary.url,
            "end_time": summary.end_time,
            "my_color": sess.player,
            "opponent": rec["black"] if sess.player == "white" else rec["white"],
            "summary": summary_text,
            "moves": moves,
            "key_moments": key_moments,
        }
    )
    return rec


def _coach_focus(records: list[dict]) -> dict:
    """The page's "what to work on" card, from the most recent games."""
    from server.core.history import _MOTIF_LABELS, _aggregate
    from server.core.plain_coach import _TIPS

    recent = records[:10]
    agg = _aggregate(recent)
    themes: Counter = Counter()
    for r in recent:
        for km in r.get("key_moments", []):
            if km["cls"] in ("blunder", "mistake"):
                themes[km.get("theme", "default")] += 1
    focus = []
    for theme, n in themes.most_common():
        if theme == "default":
            continue
        focus.append({"theme": theme, "count": n, "label": _MOTIF_LABELS.get(theme, theme.replace("_", " ")), "tip": _TIPS.get(theme, _TIPS["default"])})
        if len(focus) == 3:
            break
    return {"recent_games": len(recent), "stats": agg, "focus": focus}


def _opening_stats(records: list[dict]) -> list[dict]:
    """Match each game to an opening guide (site/openings.json) and find where you left the plan."""
    import io

    import chess
    import chess.pgn

    with open(os.path.join(ROOT, "site", "openings.json"), encoding="utf-8") as fh:
        guides = json.load(fh)["guides"]
    books = {}
    for g in guides:
        mine: dict[str, set[str]] = {}
        seen: set[str] = set()
        me = chess.WHITE if g["color"] == "white" else chess.BLACK
        for line in g["lines"]:
            b = chess.Board()
            for san, _note in line["moves"]:
                seen.add(b.epd())
                if b.turn == me:
                    mine.setdefault(b.epd(), set()).add(san)
                b.push_san(san)
        books[g["id"]] = (mine, seen)
    stats = {g["id"]: {"id": g["id"], "games": 0, "results": Counter(), "acc": [], "deviations": Counter(),
                       "dev_game": {}, "followed": 0} for g in guides}
    for r in records:
        game = chess.pgn.read_game(io.StringIO(r.get("pgn") or ""))
        if game is None:
            continue
        sans, b = [], game.board()
        for mv in list(game.mainline_moves())[:30]:
            sans.append(b.san(mv))
            b.push(mv)
        cands = [g for g in guides if g["color"] == r["my_color"] and sans[: len(g["prefix"])] == g["prefix"]]
        if not cands:
            continue
        g = max(cands, key=lambda x: len(x["prefix"]))
        mine, seen = books[g["id"]]
        me = chess.WHITE if g["color"] == "white" else chess.BLACK
        st = stats[g["id"]]
        st["games"] += 1
        st["results"][r.get("player_result") or "draw"] += 1
        if r.get("accuracy") is not None:
            st["acc"].append(r["accuracy"])
        b = chess.Board()
        deviated = False
        for i, san in enumerate(sans):
            key = b.epd()
            if key not in seen:
                break  # someone left the guide's lines: nothing to compare
            if b.turn == me and key in mine and san not in mine[key]:
                label = f"{b.fullmove_number}{'.' if me == chess.WHITE else '...'}"
                k = (label, san, sorted(mine[key])[0], i)
                st["deviations"][k] += 1
                st["dev_game"][k] = r["id"]
                deviated = True
                break
            b.push_san(san)
        if not deviated:
            st["followed"] += 1
    out = []
    for g in guides:
        st = stats[g["id"]]
        out.append({
            "id": g["id"],
            "games": st["games"],
            "results": {k: st["results"].get(k, 0) for k in ("win", "loss", "draw")},
            "avg_accuracy": round(sum(st["acc"]) / len(st["acc"]), 1) if st["acc"] else None,
            "followed": st["followed"],
            "deviations": [
                {"move": k[0], "played": k[1], "plan": k[2], "ply": k[3], "count": n, "game_id": st["dev_game"][k]}
                for k, n in sorted(st["deviations"].items(), key=lambda kv: (-kv[1], kv[0][3]))
            ][:5],
        })
    return out


def main() -> int:
    args = _parse_args()
    cache = os.path.abspath(args.cache)
    out = os.path.abspath(args.out)
    games_cache = os.path.join(cache, "games")
    os.makedirs(games_cache, exist_ok=True)
    # Locate (or download) Stockfish *before* redirecting the data dir, which is where the app
    # looks for its managed engine download.
    if not os.environ.get("STOCKFISH_PATH"):
        import subprocess

        found = subprocess.run(
            [sys.executable, os.path.join(ROOT, "scripts", "download_stockfish.py")],
            capture_output=True, text=True, check=True,
        ).stdout.strip().splitlines()[-1]
        os.environ["STOCKFISH_PATH"] = found
    # Keep the app's history/identity files inside the cache, never the user's real data dir.
    os.environ["CHESS_DATA_DIR"] = os.path.join(cache, "data")
    os.environ.setdefault("CHESS_CHESSCOM_USERNAME", args.user)
    os.environ.setdefault("CHESS_ANALYSIS_CACHE", "0")
    sys.path.insert(0, ROOT)

    from server.core import chesscom, engine

    summaries = chesscom.fetch_user_games(args.user, max=args.max)
    print(f"Fetched {len(summaries)} games for {args.user}")
    data_dir = os.environ["CHESS_DATA_DIR"]
    new = 0
    try:
        for s in summaries:
            path = os.path.join(games_cache, f"{s.game_id}.json")
            if os.path.exists(path):
                with open(path, encoding="utf-8") as fh:
                    if json.load(fh).get("site_schema") == SCHEMA:
                        continue
            print(f"  analysing {s.date} {s.white} vs {s.black} ({s.url})", flush=True)
            try:
                rec = analyse_one(s, args.user, data_dir)
            except Exception as exc:  # noqa: BLE001 - one odd game must not break the site
                print(f"    skipped: {exc}", file=sys.stderr)
                continue
            with open(path, "w", encoding="utf-8") as fh:
                json.dump(rec, fh, ensure_ascii=False)
            new += 1
    finally:
        engine.shutdown()
    print(f"Analysed {new} new game(s)")

    records = []
    for name in os.listdir(games_cache):
        with open(os.path.join(games_cache, name), encoding="utf-8") as fh:
            r = json.load(fh)
        if r.get("site_schema") == SCHEMA:
            records.append(r)
    records.sort(key=lambda r: r.get("end_time") or 0, reverse=True)
    records = records[: args.keep]

    # --- write the site -----------------------------------------------------------------
    if os.path.isdir(out):
        shutil.rmtree(out)
    shutil.copytree(os.path.join(ROOT, "site"), out)
    vendor = os.path.join(out, "vendor")
    os.makedirs(vendor, exist_ok=True)
    for f in ("chessground.min.js", "chess.min.js", "chessground.base.css", "chessground.brown.css", "chessground.cburnett.css"):
        shutil.copy(os.path.join(ROOT, "frontend", "vendor", f), vendor)
    for f in ("favicon.svg", "apple-touch-icon.png"):
        shutil.copy(os.path.join(ROOT, "frontend", f), out)
    os.makedirs(os.path.join(out, "data", "games"), exist_ok=True)
    listing = []
    for r in records:
        with open(os.path.join(out, "data", "games", f"{r['id']}.json"), "w", encoding="utf-8") as fh:
            json.dump(r, fh, ensure_ascii=False)
        listing.append(
            {
                k: r.get(k)
                for k in ("id", "url", "date", "end_time", "white", "black", "my_color", "opponent", "opponent_elo",
                          "player_elo", "player_result", "result", "accuracy", "counts", "opening", "speed", "time_control")
            }
        )
    index = {
        "user": args.user,
        "generated_at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="minutes"),
        "games": listing,
        "coach": _coach_focus(records),
        "openings": _opening_stats(records),
    }
    with open(os.path.join(out, "data", "index.json"), "w", encoding="utf-8") as fh:
        json.dump(index, fh, ensure_ascii=False)
    open(os.path.join(out, ".nojekyll"), "w").close()
    print(f"Site written to {out} ({len(listing)} games)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
