"""Plain-English, beginner-level explanations for flagged moves (engine-free, deterministic).

Built for a ~300-rated player: one short sentence on what went wrong, one on what was better,
and one rule of thumb to remember. Uses only python-chess and the static motif helpers in
`history`, plus data the analysis already produced (best line, opponent's best reply).
"""
from __future__ import annotations

from collections import Counter
from typing import Optional

import chess

from server.core.history import _allowed_mate_in_1, _is_back_rank_mate, _is_hanging, _val
from server.core.lines import material_balance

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


def _targets(b: chess.Board, square: int) -> list[int]:
    """Squares the piece on `square` threatens to win: the king, a piece worth at least as much
    as the attacker, or any unprotected knight, bishop, rook or queen."""
    pf = b.piece_at(square)
    if pf is None:
        return []
    out = []
    for sq in b.attacks(square):
        p = b.piece_at(sq)
        if p is None or p.color == pf.color:
            continue
        loose = _val(p) >= 3 and not b.attackers(p.color, sq)
        if p.piece_type == chess.KING or loose or (_val(p) >= _val(pf) and _val(p) >= 3):
            out.append(sq)
    return out


def _is_fork(board: chess.Board, move: chess.Move) -> bool:
    """Does `move` attack two targets at once, on a square where it can't simply be taken?

    Wider than history's detector, which ignores loose pieces cheaper than the forking piece
    (a queen check that also hits an unprotected rook is the classic beginner's fork).
    """
    b = board.copy(stack=False)
    b.push(move)
    hit = _targets(b, move.to_square)
    if len(hit) < 2 or _is_hanging(b, move.to_square):
        return False
    val = _val(b.piece_at(move.to_square))
    return any(
        b.piece_at(sq).piece_type == chess.KING or _val(b.piece_at(sq)) > val or not b.attackers(b.turn, sq)
        for sq in hit
    )


def _fork_targets(board: chess.Board, move: chess.Move) -> list[str]:
    b = board.copy(stack=False)
    b.push(move)
    return [_pname(b.piece_at(sq)) for sq in _targets(b, move.to_square)]


def _and(items: list[str]) -> str:
    counts = Counter(items)  # two bishops read as "two bishops", not "bishop"
    items = [n if c == 1 else f"{'two' if c == 2 else 'three' if c == 3 else c} {n}s" for n, c in counts.items()]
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
    # Themes feed the player's weakness stats, so a cause only counts when the engine's actual
    # best reply exploits it. Without a known reply, fall back to the static checks.
    reply: Optional[chess.Move] = None
    if reply_uci:
        try:
            reply = chess.Move.from_uci(reply_uci)
        except ValueError:
            reply = None
        if reply is not None and reply not in after.legal_moves:
            reply = None

    def taken(squares: set[int]) -> list[int]:
        hit = squares if reply is None else squares & {reply.to_square}
        return sorted(hit, key=lambda s: -_val(after.piece_at(s)))

    mate = None if after.is_game_over() else _allowed_mate_in_1(after)
    hanging_before = _hanging_pieces(board, me)
    hanging_after = _hanging_pieces(after, me)
    if reply is not None:
        fork = reply if _is_fork(after, reply) else None
    else:
        fork = next((m for m in after.legal_moves if _is_fork(after, m)), None)
    if mate is not None:
        what = f"This allows checkmate in one: your opponent plays {after.san(mate)}."
        key = "back_rank" if _is_back_rank_mate(after, mate, me) else "allowed_mate"
    elif taken(hanging_after & {move.to_square}):
        p = after.piece_at(move.to_square)
        defended = bool(after.attackers(me, move.to_square))
        how = "a cheaper piece can take it" if defended else "nothing protects it"
        what = f"Your {_pname(p)} on {_sq(move.to_square)} can be captured — {how}."
        key = "hung_piece"
    elif taken(hanging_after - hanging_before - {move.to_square}):
        sq = taken(hanging_after - hanging_before - {move.to_square})[0]
        what = f"After this move your {_pname(after.piece_at(sq))} on {_sq(sq)} can be captured."
        key = "left_hanging"
    elif taken(hanging_before & hanging_after):
        sq = taken(hanging_before & hanging_after)[0]
        what = f"Your {_pname(after.piece_at(sq))} on {_sq(sq)} was under attack, and this move didn't save it."
        key = "ignored_threat"
    elif fork is not None:
        targets = _fork_targets(after, fork)
        what = (
            f"This lets your opponent play {after.san(fork)}, a fork — one piece attacks your "
            f"{_and(targets)} at the same time."
        )
        key = "allowed_fork"
    elif reply is not None:
        san = after.san(reply)
        victim = after.piece_at(reply.to_square)
        after2 = after.copy(stack=False)
        after2.push(reply)
        capturer = after.piece_at(reply.from_square)
        is_trade = bool(after2.attackers(me, reply.to_square)) and _val(capturer) >= _val(victim)
        if victim and _val(victim) >= 3 and not is_trade:
            what = f"Your opponent answers {san}, winning your {_pname(victim)}."
            key = "lost_material"
        elif classification == "inaccuracy":
            what = f"Not a big mistake. Your opponent's best reply is {san}."
        elif victim and is_trade:
            what = f"Your opponent can trade with {san}, and after the trade you are worse off."
        elif after.gives_check(reply):
            what = f"Your opponent answers {san} with check, and your position gets worse."
        else:
            what = f"Your opponent's best reply is {san}, and your position gets worse."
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
                better = f"{bsan} gives check."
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


# --------------------------------------------------------------------------------------
# Move-by-move narration of a line (the better line, or the line punishing the played move)
# --------------------------------------------------------------------------------------
_GAIN_WORDS = {1: "a pawn", 2: "two pawns", 3: "a piece", 5: "a rook", 9: "the queen"}


def _material_words(n: int) -> str:
    return _GAIN_WORDS.get(n, f"{n} points of material")


def _threat_after(b: chess.Board, move: chess.Move) -> Optional[str]:
    """What the piece that just moved now attacks (a bigger or unprotected enemy piece)."""
    piece = b.piece_at(move.to_square)
    if piece is None:
        return None
    best = None
    for sq in b.attacks(move.to_square):
        t = b.piece_at(sq)
        if not t or t.color == piece.color or t.piece_type == chess.KING:
            continue
        if _val(t) > _val(piece) or (_val(t) >= 3 and not b.attackers(t.color, sq)):
            if best is None or _val(t) > _val(b.piece_at(best)):
                best = sq
    return None if best is None else _pname(b.piece_at(best))


def narrate_line(fen: str, line_uci: list[str], me: str, *, max_plies: int = 10) -> dict:
    """Explain each move of a line in plain words, plus a one-line result.

    `me` is "white"/"black" (the reviewed player). Returns {"steps": [{uci, san, by, text}],
    "material": net material change for me over the line, "summary": str}.
    """
    board = chess.Board(fen)
    my_color = chess.WHITE if me == "white" else chess.BLACK
    start_mat = material_balance(board, my_color)
    steps = []
    prev_to: Optional[int] = None
    for u in line_uci[:max_plies]:
        try:
            move = chess.Move.from_uci(u)
        except ValueError:
            break
        if move not in board.legal_moves:
            break
        mine = board.turn == my_color
        who = "You" if mine else "Your opponent"
        their = "the" if mine else "your"
        san = board.san(move)
        moved = board.piece_at(move.from_square)
        victim = board.piece_at(move.to_square)
        if board.is_en_passant(move):
            victim = chess.Piece(chess.PAWN, not board.turn)
        was_attacked = _is_hanging(board, move.from_square) if moved and moved.piece_type != chess.PAWN else False
        in_check = board.is_check()
        is_castle = board.is_castling(move)
        is_fork = _is_fork(board, move)
        board.push(move)
        if board.is_checkmate():
            text = f"{who} play{'s' if not mine else ''} {san} — checkmate!"
        else:
            if is_castle:
                text = f"{who} castle{'s' if not mine else ''} — the king is safer."
            elif victim and prev_to == move.to_square:
                text = f"{who} take{'s' if not mine else ''} back on {_sq(move.to_square)} ({san})."
            elif victim:
                text = f"{who} take{'s' if not mine else ''} {their} {_pname(victim)} ({san})."
            elif move.promotion:
                text = f"{who} promote{'s' if not mine else ''} to a {chess.piece_name(move.promotion)} ({san})."
            elif in_check and not victim:
                text = f"{who} get{'s' if not mine else ''} out of check ({san})."
            elif was_attacked:
                text = f"{who} move{'s' if not mine else ''} the {_pname(moved)} out of danger ({san})."
            else:
                text = f"{who} play{'s' if not mine else ''} {san}."
            extras = []
            if board.is_check():
                extras.append("with check")
            if is_fork:
                extras.append("a fork — two pieces attacked at once")
            else:
                t = _threat_after(board, move)
                if t:
                    extras.append(f"now attacking {'the' if mine else 'your'} {t}")
            if extras:
                text = text[:-1] + ", " + " and ".join(extras) + "."
        steps.append({"uci": u, "san": san, "by": "you" if mine else "opponent", "text": text})
        prev_to = move.to_square
        if board.is_game_over():
            break

    diff = material_balance(board, my_color) - start_mat
    if board.is_checkmate():
        summary = "It ends in checkmate — " + ("you win." if board.turn != my_color else "you get mated.")
    elif diff > 0:
        summary = f"Result: you come out {_material_words(diff)} ahead."
    elif diff < 0:
        summary = f"Result: you lose {_material_words(-diff)}."
    else:
        summary = "Result: material stays even."
    return {"steps": steps, "material": diff, "summary": summary}


def _outcome_phrase(story: dict) -> str:
    if story["summary"].startswith("It ends in checkmate"):
        return "checkmate for you" if "you win" in story["summary"] else "getting checkmated"
    d = story["material"]
    if d > 0:
        return f"{_material_words(d)} ahead"
    if d < 0:
        return f"{_material_words(-d)} down"
    return "even on material"


def compare_lines(best_san: str, played_san: str, better: dict, played: dict,
                  win_better: float | None, win_played: float | None) -> str:
    """Why the better move beats the played one.

    The verdict comes from the engine's winning chances (it weighs the whole position: activity,
    king safety, threats). Material from the narrated lines is only used as the reason when it
    agrees. Otherwise say that material doesn't explain it; never invent a positional reason.
    """
    b, p = _outcome_phrase(better), _outcome_phrase(played)
    chances = ""
    if win_better is not None and win_played is not None:
        chances = f" Winning chances: {round(win_better)}% vs {round(win_played)}%."
    mate_b = better["summary"].startswith("It ends in checkmate") and "you win" in better["summary"]
    if mate_b or better["material"] > played["material"]:
        return f"With {best_san} you end up {b}; after {played_san} you end up {p}.{chances}"
    if better["material"] < played["material"]:
        return (f"Counting pieces doesn't explain this one: the {best_san} line ends with you {b}, the "
                f"{played_san} line with you {p}. Stockfish still prefers {best_san} because it judges the "
                f"whole position, not only the pieces taken in these few moves.{chances}")
    return (f"Both lines end with the same material, so the difference is in the position, not in pieces "
            f"won. Stockfish prefers {best_san} to {played_san}.{chances}")


def soften_summary(story: dict, other: dict) -> dict:
    """For the better line: don't end on a bare 'you lose a pawn' that seems to contradict the verdict."""
    if story["material"] < 0 and story["material"] < other["material"]:
        story = dict(story)
        story["summary"] = (f"For now you're {_material_words(-story['material'])} down in this line, "
                            "but Stockfish still prefers it (see below).")
    return story
