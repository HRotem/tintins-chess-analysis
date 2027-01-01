"""The local coach server: update button, progress, safe switch-over and seeding."""
from __future__ import annotations

import json
import os
import sys
import threading
import time
import urllib.error
import urllib.request

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(__file__)), "scripts"))
import build_site  # noqa: E402
import run_coach  # noqa: E402

BUILD = """
import os, sys
out, fail = sys.argv[1], sys.argv[2] == "fail"
os.makedirs(out, exist_ok=True)
print("To analyse: 2"); print("  analysed 2/2: x vs y"); print("Analysed 2 new game(s)")
if fail: sys.exit("Chess.com is down")
open(os.path.join(out, "index.html"), "w").write("built " + os.path.basename(out))
open(os.path.join(out, "app.js"), "w").write("1")
"""


@pytest.fixture
def served(tmp_path):
    coach = run_coach.Coach(str(tmp_path / "home"), str(tmp_path / "cache"), "me", 5)
    coach.mode = "ok"
    coach.command = lambda out: [sys.executable, "-c", BUILD, out, coach.mode]
    server = run_coach.Server(("127.0.0.1", 0), run_coach.make_handler(coach))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield coach, f"http://127.0.0.1:{server.server_address[1]}/"
    server.shutdown()
    server.server_close()


def _get(url):
    with urllib.request.urlopen(url, timeout=5) as r:
        return r.read().decode(), r.headers


def _update(url, headers={"X-Coach": "1"}):
    urllib.request.urlopen(urllib.request.Request(url + "api/update", method="POST", headers=headers), timeout=5)
    for _ in range(100):
        s = json.loads(_get(url + "api/status")[0])
        if not s["running"]:
            return s
        time.sleep(0.05)
    raise AssertionError("update never finished")


def test_button_builds_and_switches_and_a_failure_keeps_the_old_site(served):
    coach, url = served
    assert "Getting your games ready" in _get(url)[0]
    s = _update(url)
    assert s["ready"] and s["added"] == 2 and s["total"] == 2 and s["error"] is None
    assert _get(url)[0] == "built a"
    assert _get(url + "app.js")[1]["Content-Type"] == "text/javascript"
    _update(url)
    assert _get(url)[0] == "built b"
    coach.mode = "fail"
    assert _update(url)["error"] == "Chess.com is down"
    assert _get(url)[0] == "built b"


def test_other_websites_cannot_trigger_an_update(served):
    with pytest.raises(urllib.error.HTTPError) as e:
        _update(served[1], headers={})
    assert e.value.code == 403


def test_seed_reuses_only_matching_reviews(tmp_path):
    pub = tmp_path / "pub"
    (pub / "data" / "games").mkdir(parents=True)
    ids = ["good", "old", "../evil"]
    (pub / "data" / "index.json").write_text(json.dumps({"user": "Me", "games": [{"id": i} for i in ids]}))
    (pub / "data" / "games" / "good.json").write_text(json.dumps({"id": "good", "site_schema": build_site.SCHEMA}))
    (pub / "data" / "games" / "old.json").write_text(json.dumps({"id": "old", "site_schema": 1}))
    coach = run_coach.Coach(str(tmp_path / "h"), str(tmp_path / "c"), "me", 5, pub.as_uri() + "/")
    coach._seed()
    assert os.listdir(tmp_path / "c" / "games") == ["good.json"]
    other = run_coach.Coach(str(tmp_path / "h"), str(tmp_path / "c2"), "someone", 5, pub.as_uri() + "/")
    other._seed()
    assert os.listdir(tmp_path / "c2" / "games") == []
