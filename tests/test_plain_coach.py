"""Plain-English explanations for flagged moves (engine-free)."""
from __future__ import annotations

import chess

from server.core.plain_coach import explain


def _fen(moves: str) -> str:
    b = chess.Board()
    for m in moves.split():
        b.push_san(m)
    return b.fen()


def test_allowed_mate_in_one_is_named():
    # 1.f3 e5 2.g4?? allows Qh4#.
    fen = _fen("f3 e5")
    out = explain(fen, "g2g4", ["b1c3"], None, move_number=2)
    assert "checkmate in one" in out["what"] and "Qh4#" in out["what"]
    assert out["theme"] == "allowed_mate"


def test_missed_mate_in_one():
    # Scholar's mate position: Qxf7# was available.
    fen = _fen("e4 e5 Bc4 Nc6 Qh5 Nf6")
    out = explain(fen, "d2d3", ["h5f7"], None, move_number=4)
    assert out["better"].startswith("Qxf7# was checkmate")
    assert out["theme"] == "missed_mate"


def test_hung_piece():
    # 1.e4 d5 2.Qg4?? hangs the queen to Bxg4.
    fen = _fen("e4 d5")
    out = explain(fen, "d1g4", ["e4d5"], None, move_number=2)
    assert "queen on g4 can be captured" in out["what"]
    assert out["theme"] == "hung_piece"


def test_opening_tip_bishop_blocking_d_pawn():
    fen = _fen("e4 e5 Nf3 Nc6")
    out = explain(fen, "f1d3", ["f1c4"], None, move_number=3, classification="inaccuracy")
    assert "in front of your own d-pawn" in out["tip"]


def test_win_chances_appended():
    fen = _fen("e4 e5 Nf3 Nc6")
    out = explain(fen, "f1d3", ["f1c4"], None, move_number=3, win_before=52.4, win_after=44.6)
    assert "52% → 45%" in out["what"]
