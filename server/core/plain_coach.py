"""Plain-English, beginner-level explanations for flagged moves (engine-free, deterministic).

Built for a ~300-rated player: one short sentence on what went wrong, one on what was better,
and one rule of thumb to remember. Uses only python-chess and the static motif helpers in
`history`, plus data the analysis already produced (best line, opponent's best reply).
"""
from __future__ import annotations

from typing import Optional

import chess

from server.core.history import _allowed_mate_in_1, _is_fork, _is_hanging, _val

_TIPS = {
    "allowed_mate": "Before every move, look at every check your opponent could give — one of them might be mate.",
    "hung_piece": "Blunder check: after your move, is every one of your pieces still protected?",
    "left_hanging": "When you move a piece, ask what it was protecting. Moving a defender can leave something hanging.",
    "ignored_threat": "First ask: what is my opponent threatening? Save attacked pieces before making your own plans.",
    "allowed_fork": "Watch for squares where one enemy piece (often a knight) could attack two of yours at once.",
    "missed_mate": "Always check your checks first — sometimes one of them is checkmate.",
    "missed_capture": "Every turn, look at what you can capture. A free piece is the easiest win in chess.",
    "missed_fork": "Look for moves that attack two things at once — your opponent can only save one.",
    "back_rank": "Once you've castled, give your king an escape square (a pawn move like h3/h6) so a rook can't mate you on the back rank.",
    "lost_material": "Checks, captures, threats — look at them for both sides before you move.",
    "default": "Checks, captures, threats — look at them for both sides before you move.",
}


def _pname(piece: Optional[chess.Piece]) -> str:
    return chess.piece_name(piece.piece_type) if piece else "piece"


def _sq(square: int) -> str:
    return chess.square_name(square)


def _fork_targets(board: chess.Board, move: chess.Move) -> list[str]:
    b = board.copy(stack=False)
    b.push(move)
    pf = b.piece_at(move.to_square)
    names = []
    for sq in b.attacks(move.to_square):
        p = b.piece_at(sq)
        if p and pf and p.color != pf.color and (p.piece_type == chess.KING or _val(p) >= _val(pf)):
            names.append(_pname(p))
    return names


def _and(items: list[str]) -> str:
    items = list(dict.fromkeys(items))  # dedupe, keep order
    if len(items) <= 1:
        return "".join(items)
    return ", ".join(items[:-1]) + " and " + items[-1]


def _hanging_pieces(board: chess.Board, color: chess.Color) -> set[int]:
    return {
        sq
        for sq, p in board.piece_map().items()
        if p.color == color and p.piece_type not in (chess.KING, chess.PAWN) and _is_hanging(board, sq)
    }


def _new_big_target(board: chess.Board, b2: chess.Board, best: chess.Move, me: chess.Color) -> Optional[int]:
    """A rook/queen (or undefended minor) the best move newly attacks, if any."""
    for sq in b2.attacks(best.to_square):
        p = b2.piece_at(sq)
        if not p or p.color == me or p.piece_type == chess.KING:
            continue
        already = best.from_square in board.attackers(me, sq) or any(
            s != best.from_square for s in board.attackers(me, sq)
        )
        if already:
            continue
        if _val(p) >= 5 or (_val(p) >= 3 and not b2.attackers(not me, sq)):
            return sq
    return None


def _opening_tip(board: chess.Board, move: chess.Move, move_number: int) -> Optional[str]:
    """Simple opening-principle reminders for the first ~10 moves."""
    if move_number > 10:
        return None
    piece = board.piece_at(move.from_square)
    if piece is None:
        return None
    me = piece.color
    rank2 = 1 if me == chess.WHITE else 6
    to_file = chess.square_file(move.to_square)
    to_rank = chess.square_rank(move.to_square)
    if piece.piece_type == chess.BISHOP and to_file in (3, 4) and to_rank == rank2 + (1 if me == chess.WHITE else -1):
        pawn_sq = chess.square(to_file, rank2)
        if board.piece_at(pawn_sq) == chess.Piece(chess.PAWN, me):
            file = "de"[to_file - 3]
            home = "c4" if me == chess.WHITE else "c5"
            return (
                f"Don't put your bishop in front of your own {file}-pawn — it blocks that pawn and "
                f"your other bishop. In the Italian the bishop belongs on {home}."
            )
    if piece.piece_type == chess.QUEEN and move_number <= 6:
        return "Bringing the queen out early lets your opponent chase it while developing. Knights and bishops first."
    if piece.piece_type == chess.PAWN and chess.square_file(move.from_square) in (0, 7) and move_number <= 8:
        return "Edge-pawn moves in the opening waste time. Develop knights and bishops and castle first."
    if piece.piece_type == chess.KING and not board.is_castling(move):
        return "Try not to move your king in the opening — castle instead to get it safe."
    return None


def explain(
    fen_before: str,
    move_uci: str,
    best_line_uci: list[str] | None,
    reply_uci: Optional[str] = None,
    *,
    motifs: list[str] | None = None,
    move_number: int = 0,
    win_before: float | None = None,
    win_after: float | None = None,
    classification: str = "mistake",
) -> dict:
    """Return {"what", "better", "tip"} sentences for one flagged move."""
    motifs = motifs or []
    board = chess.Board(fen_before)
    move = chess.Move.from_uci(move_uci)
    me = board.turn
    after = board.copy(stack=False)
    after.push(move)
    key = "default"
    what = ""

    # --- what went wrong ---------------------------------------------------------------
    mate = None if after.is_game_over() else _allowed_mate_in_1(after)
    hanging_before = _hanging_pieces(board, me)
    hanging_after = _hanging_pieces(after, me)
    if mate is not None:
        what = f"This allows checkmate in one: your opponent plays {after.san(mate)}."
        key = "back_rank" if "back_rank" in motifs else "allowed_mate"
    elif move.to_square in hanging_after:
        p = after.piece_at(move.to_square)
        defended = bool(after.attackers(me, move.to_square))
        how = "a cheaper piece can take it" if defended else "nothing protects it"
        what = f"Your {_pname(p)} on {_sq(move.to_square)} can be captured — {how}."
        key = "hung_piece"
    elif hanging_after - hanging_before - {move.to_square}:
        sq = sorted(hanging_after - hanging_before, key=lambda s: -_val(after.piece_at(s)))[0]
        what = (
            f"Moving this {_pname(board.piece_at(move.from_square))} left your "
            f"{_pname(after.piece_at(sq))} on {_sq(sq)} unprotected."
        )
        key = "left_hanging"
    elif (hanging_before & hanging_after) and move.from_square not in hanging_before:
        sq = sorted(hanging_before & hanging_after, key=lambda s: -_val(after.piece_at(s)))[0]
        what = f"Your {_pname(after.piece_at(sq))} on {_sq(sq)} was under attack, and this move didn't save it."
        key = "ignored_threat"
    else:
        fork = next((m for m in after.legal_moves if _is_fork(after, m)), None) if not after.is_game_over() else None
        if fork is not None:
            targets = [t for t in _fork_targets(after, fork) if t]
            what = (
                f"This lets your opponent play {after.san(fork)}, a fork — one piece attacks your "
                f"{_and(targets)} at the same time."
            )
            key = "allowed_fork"
        elif reply_uci:
            try:
                reply = chess.Move.from_uci(reply_uci)
            except ValueError:
                reply = None
            if reply is not None and reply in after.legal_moves:
                san = after.san(reply)
                victim = after.piece_at(reply.to_square)
                after2 = after.copy(stack=False)
                after2.push(reply)
                capturer = after.piece_at(reply.from_square)
                is_trade = bool(after2.attackers(me, reply.to_square)) and _val(capturer) >= _val(victim)
                if classification == "inaccuracy":
                    what = f"Not a big mistake, but a bit passive — your opponent can answer {san}."
                elif after.is_capture(reply) and victim and _val(victim) >= 3 and not is_trade:
                    what = f"Your opponent answers {san}, winning your {_pname(victim)}."
                    key = "lost_material"
                elif after.is_capture(reply) and victim and is_trade:
                    what = f"Your opponent can trade with {san}, and after the trade you are worse off."
                elif after.gives_check(reply):
                    what = f"Your opponent answers {san} with check, and your position gets worse."
                else:
                    what = f"After {san}, your opponent gets the upper hand."
    if not what:
        what = "This lets your advantage slip."
    if win_before is not None and win_after is not None:
        what += f" (Your winning chances: {round(win_before)}% → {round(win_after)}%.)"

    # --- what was better ---------------------------------------------------------------
    better = ""
    line = [m for m in (best_line_uci or [])]
    if line:
        best = chess.Move.from_uci(line[0])
        if best in board.legal_moves:
            bsan = board.san(best)
            b2 = board.copy(stack=False)
            b2.push(best)
            target = board.piece_at(best.to_square)
            if b2.is_checkmate():
                better = f"{bsan} was checkmate!"
                key = "missed_mate"
            elif "missed_mate" in motifs:
                better = f"You had a forced checkmate starting with {bsan}."
                key = "missed_mate"
            elif board.is_capture(best) and target and _val(target) >= 3 and (
                not board.attackers(not me, best.to_square)
                or _val(board.piece_at(best.from_square)) < _val(target)
            ):
                better = f"{bsan} wins the {_pname(target)} on {_sq(best.to_square)}."
                if key in ("default", "lost_material"):
                    key = "missed_capture"
            elif _is_fork(board, best):
                better = f"{bsan} is a fork — it attacks the {_and(_fork_targets(board, best))} at once."
                if key in ("default", "lost_material"):
                    key = "missed_fork"
            elif best.from_square in hanging_before:
                better = f"{bsan} saves your {_pname(board.piece_at(best.from_square))}, which was under attack."
            elif (sq := _new_big_target(board, b2, best, me)) is not None:
                better = f"{bsan} attacks the {_pname(b2.piece_at(sq))} on {_sq(sq)}."
            elif move_number <= 12 and board.piece_at(best.from_square).piece_type == chess.PAWN and chess.square_file(best.to_square) in (3, 4) and chess.square_rank(best.to_square) in (3, 4):
                better = f"{bsan} — fight for the center with your pawns."
            elif board.is_castling(best):
                better = f"{bsan} — castling gets your king safe."
            elif board.gives_check(best):
                better = f"{bsan} gives check and keeps the pressure on."
            else:
                better = f"{bsan} was the better move."
            if len(line) > 1:
                sans = []
                tmp = board.copy(stack=False)
                for u in line[:6]:
                    mv = chess.Move.from_uci(u)
                    if mv not in tmp.legal_moves:
                        break
                    sans.append(tmp.san(mv))
                    tmp.push(mv)
                if len(sans) > 1:
                    better += f" Example line: {' '.join(sans)}."

    tip = _opening_tip(board, move, move_number) or _TIPS.get(key, _TIPS["default"])
    return {"what": what, "better": better, "tip": tip, "theme": key}
