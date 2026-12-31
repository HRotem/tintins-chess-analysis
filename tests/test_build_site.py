"""The coach site's build helpers: practice cards, puzzles and cache-busting."""
from __future__ import annotations

import os
import sys

import chess

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(__file__)), "scripts"))
import build_site  # noqa: E402
from server.core import plain_coach  # noqa: E402

FEN = "rnbqkbnr/pppp1ppp/8/4p2Q/4P3/8/PPPP1PPP/RNB1KBNR b KQkq - 1 2"


def _record(**km):
    k = {"cls": "blunder", "ply": 4, "best_uci": "b8c6", "win_before": 54, "fen_before": FEN, "drop": 37, **km}
    return {"id": "1", "opponent": "x", "date": "2026.12.27", "my_color": "black", "key_moments": [k]}


def test_mistake_cards_keep_only_useful_positions():
    assert [c["id"] for c in build_site._mistake_cards([_record()])] == ["1-4"]
    assert not build_site._mistake_cards([_record(cls="inaccuracy")])
    assert not build_site._mistake_cards([_record(best_uci=None)])
    assert not build_site._mistake_cards([_record(win_before=4)])  # already lost: nothing to find


def test_puzzles_are_legal_and_match_the_themes_on_offer():
    puzzles = build_site._puzzles()
    assert len(puzzles) > 300
    for p in puzzles:
        b = chess.Board(p["fen"])
        assert len(p["moves"]) % 2 == 0 and set(p["t"]) <= set(build_site.PUZZLE_THEMES)
        for u in p["moves"]:
            m = chess.Move.from_uci(u)
            assert m in b.legal_moves
            b.push(m)


def test_version_assets_rewrites_local_references_only(tmp_path):
    (tmp_path / "index.html").write_text('<link href="style.css"><link href="vendor/a.css"><script src="app.js">')
    (tmp_path / "app.js").write_text('import { x } from "./common.js";\nimport { y } from "./vendor/chess.min.js";')
    (tmp_path / "common.js").write_text("export const x = 1;")
    (tmp_path / "style.css").write_text("a{}")
    build_site._version_assets(str(tmp_path))
    html, js = (tmp_path / "index.html").read_text(), (tmp_path / "app.js").read_text()
    assert "style.css?v=" in html and "app.js?v=" in html and '"vendor/a.css"' in html
    assert "./common.js?v=" in js and '"./vendor/chess.min.js"' in js


def test_theme_needs_the_engine_reply_to_exploit_it():
    # After 2...g6 White's best is Qxe5+ (forking king and rook): that reply decides the theme.
    args = dict(motifs=[], move_number=2, win_before=54, win_after=17, classification="blunder")
    assert plain_coach.explain(FEN, "g7g6", ["b8c6"], "h5e5", **args)["theme"] == "allowed_fork"
    assert plain_coach.explain(FEN, "g7g6", ["b8c6"], "h5f3", **args)["theme"] != "allowed_fork"


def test_fork_names_both_targets_of_the_same_kind():
    assert plain_coach._and(["bishop", "bishop"]) == "two bishops"
    assert plain_coach._and(["king", "rook"]) == "king and rook"
