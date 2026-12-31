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


def test_narrate_line_wins_rook_and_compares():
    from server.core.plain_coach import compare_lines, narrate_line

    b = chess.Board()
    for m in "d4 Nc6 e4 e5 c3 exd4 cxd4 d6 Qd2 Bd7 b4 Nf6 b5 Nxe4 Qe3 Qe7 bxc6 Bxc6 f3 Nf6 d5 Nxd5 Qe2 g6 f4".split():
        b.push_san(m)
    fen = b.fen()

    def ucis(sans):
        t, out = b.copy(), []
        for s in sans.split():
            mv = t.parse_san(s)
            out.append(mv.uci())
            t.push(mv)
        return out

    better = narrate_line(fen, ucis("Bg7 Qxe7+ Nxe7 Bd2 Bxa1"), "black")
    texts = [s["text"] for s in better["steps"]]
    assert texts[0] == "You play Bg7, now attacking the rook."
    assert texts[1] == "Your opponent takes your queen (Qxe7+), with check."
    assert texts[2] == "You take back on e7 (Nxe7)."
    assert [s["by"] for s in better["steps"]] == ["you", "opponent", "you", "opponent", "you"]
    assert better["material"] == 5 and "a rook ahead" in better["summary"]

    played = narrate_line(fen, ucis("Bh6 a4 Nxf4 Qxe7+ Kxe7 Kf2"), "black")
    why = compare_lines("Bg7", "Bh6", better, played, 87, 62)
    assert why == "With Bg7 you end up a rook ahead; after Bh6 you end up a pawn ahead. Winning chances: 87% vs 62%."


def test_narrate_line_checkmate():
    from server.core.plain_coach import narrate_line

    fen = _fen("e4 e5 Bc4 Nc6 Qh5 Nf6")
    out = narrate_line(fen, ["h5f7"], "white")
    assert out["steps"][0]["text"] == "You play Qxf7# — checkmate!"
    assert out["summary"] == "It ends in checkmate — you win."


def test_compare_lines_material_sacrifice_is_not_called_worse():
    from server.core.plain_coach import compare_lines, soften_summary

    better = {"material": -1, "summary": "Result: you lose a pawn.", "steps": []}
    played = {"material": 0, "summary": "Result: material stays even.", "steps": []}
    why = compare_lines("f4", "b3", better, played, 49, 35)
    assert why.startswith("Counting pieces doesn't explain this one")
    assert "a pawn down" in why and "even on material" in why
    assert "Winning chances: 49% vs 35%." in why
    assert "still prefers" in soften_summary(better, played)["summary"]
