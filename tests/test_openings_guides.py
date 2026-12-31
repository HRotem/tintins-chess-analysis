"""The coach site's opening guides (site/openings.json) must be legal, well-formed lines."""
from __future__ import annotations

import json
import os

import chess

PATH = os.path.join(os.path.dirname(os.path.dirname(__file__)), "site", "openings.json")


def test_every_guide_line_is_legal_and_starts_with_its_prefix():
    guides = json.load(open(PATH, encoding="utf-8"))["guides"]
    assert guides
    for g in guides:
        assert g["color"] in ("white", "black") and g["intro"]
        for line in g["lines"]:
            sans = [m[0] for m in line["moves"]]
            assert sans[: len(g["prefix"])] == g["prefix"], (g["id"], line["id"])
            b = chess.Board()
            for san, note in line["moves"]:
                assert note, (g["id"], line["id"], san)
                b.push_san(san)  # raises on an illegal move
