#!/usr/bin/env python3
"""Run the coach website on your own computer, with a button that fetches and analyses new games.

    uv run python scripts/run_coach.py            # http://127.0.0.1:8770, opens the browser
    uv run python scripts/run_coach.py --lan      # also reachable from your phone on the same Wi-Fi

Same pages as the GitHub Pages site. The page's "Get new games" button calls POST /api/update,
which runs build_site.py here; no GitHub workflow is involved. Games the published site has
already analysed are downloaded from it, so the first start is quick.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import socket
import subprocess
import sys
import threading
import urllib.request
import webbrowser
from concurrent.futures import ThreadPoolExecutor
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_site  # noqa: E402

PUBLISHED = "https://hrotem.github.io/tintins-chess-analysis/"


class Coach:
    """Builds the site in the background and knows which finished build to serve.

    Builds alternate between two folders and are switched over only when complete, so a page
    never sees a half-written site and a failed update leaves the previous one in place.
    """

    def __init__(self, home: str, cache: str, user: str, max_games: int, seed: str = "") -> None:
        self.home, self.cache, self.user, self.max, self.seed = home, cache, user, max_games, seed
        self._lock = threading.Lock()
        self._proc: subprocess.Popen | None = None
        self._pointer = os.path.join(home, "current")
        self.state = {"local": True, "running": False, "done": 0, "total": 0, "added": 0, "error": None}
        os.makedirs(home, exist_ok=True)

    def site_dir(self) -> str:
        """The folder of the last finished build ('' before the first one)."""
        try:
            with open(self._pointer, encoding="utf-8") as fh:
                path = os.path.join(self.home, fh.read().strip())
        except OSError:
            return ""
        return path if os.path.isfile(os.path.join(path, "index.html")) else ""

    def status(self) -> dict:
        return {**self.state, "ready": bool(self.site_dir())}

    def update(self) -> None:
        """Start an update unless one is already running."""
        with self._lock:
            if self.state["running"]:
                return
            self.state.update(running=True, done=0, total=0, added=0, error=None)
        threading.Thread(target=self._run, daemon=True).start()

    def _run(self) -> None:
        error = None
        try:
            self._seed()
            error = self._build()
        except Exception as exc:  # noqa: BLE001 - shown on the page; the server keeps running
            error = str(exc)
        if error:
            print(f"Update failed: {error}", flush=True)
        self.state.update(running=False, error=error)

    def command(self, out: str) -> list[str]:
        return [sys.executable, os.path.join(build_site.ROOT, "scripts", "build_site.py"), "--user", self.user,
                "--max", str(self.max), "--out", out, "--cache", self.cache]

    def _build(self) -> str | None:
        name = "b" if os.path.basename(self.site_dir()) == "a" else "a"
        env = {**os.environ, "PYTHONUNBUFFERED": "1", "PYTHONIOENCODING": "utf-8"}
        last = ""
        self._proc = subprocess.Popen(self.command(os.path.join(self.home, name)), env=env, encoding="utf-8",
                                      errors="replace", stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        for line in self._proc.stdout:
            print(line, end="", flush=True)
            last = line.strip() or last
            if m := re.search(r"analysed (\d+)/(\d+)", line):
                self.state.update(done=int(m[1]), total=int(m[2]))
            elif m := re.match(r"To analyse: (\d+)", line):
                self.state["total"] = int(m[1])
            elif m := re.match(r"Analysed (\d+) new", line):
                self.state["added"] = int(m[1])
        if self._proc.wait() != 0:
            return last or "the build stopped unexpectedly"
        with open(self._pointer, "w", encoding="utf-8") as fh:
            fh.write(name)
        return None

    def _seed(self) -> None:
        """Copy reviews the published site already has. Best effort: otherwise we analyse here."""
        if not self.seed:
            return
        games = os.path.join(self.cache, "games")
        os.makedirs(games, exist_ok=True)

        def get(path: str) -> dict:
            with urllib.request.urlopen(self.seed + path, timeout=8) as r:
                return json.load(r)

        def copy(gid: str) -> None:
            try:
                rec = get(f"data/games/{gid}.json")
                if rec.get("site_schema") != build_site.SCHEMA or rec.get("id") != gid:
                    return
                path = os.path.join(games, f"{gid}.json")
                with open(path + ".part", "w", encoding="utf-8") as fh:
                    json.dump(rec, fh, ensure_ascii=False)
                os.replace(path + ".part", path)
            except (OSError, ValueError):
                pass

        try:
            index = get("data/index.json")
            if index["user"].lower() != self.user.lower():
                return
            ids = [g["id"] for g in index["games"] if re.fullmatch(r"\w+", str(g["id"]))]
        except (OSError, ValueError, KeyError, TypeError):
            return
        missing = [i for i in ids if not self._current(os.path.join(games, f"{i}.json"))]
        with ThreadPoolExecutor(8) as pool:
            list(pool.map(copy, missing))

    @staticmethod
    def _current(path: str) -> bool:
        try:
            with open(path, encoding="utf-8") as fh:
                return json.load(fh).get("site_schema") == build_site.SCHEMA
        except (OSError, ValueError):
            return False

    def stop(self) -> None:
        if self._proc and self._proc.poll() is None:
            self._proc.terminate()


WAITING = b"""<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Chess Coach</title><body style="background:#161512;color:#e8e6e3;font:17px system-ui;text-align:center;padding:20vh 20px">
<h2>Getting your games ready</h2><p id="s">Fetching from Chess.com...</p><script>
setInterval(async()=>{try{const s=await(await fetch("api/status")).json();
if(s.ready)location.reload();else if(s.error){document.getElementById("s").textContent="That didn't work: "+s.error+" - close the program and start it again.";}
else if(s.total)document.getElementById("s").textContent="Analysing game "+Math.min(s.done+1,s.total)+" of "+s.total+"...";}catch{}},1000)</script>"""


def make_handler(coach: Coach):
    class Handler(SimpleHTTPRequestHandler):
        # Windows can have these mapped wrongly in the registry, and browsers then refuse the files.
        extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".js": "text/javascript",
                          ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm",
                          ".svg": "image/svg+xml"}

        def __init__(self, *a, **kw):
            super().__init__(*a, directory=coach.site_dir() or coach.home, **kw)

        def _send(self, body: bytes, ctype: str, code: int = 200) -> None:
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def _status(self) -> None:
            self._send(json.dumps(coach.status()).encode(), "application/json")

        def do_GET(self) -> None:  # noqa: N802
            if self.path.split("?")[0] == "/api/status":
                return self._status()
            if not coach.site_dir():
                return self._send(WAITING, "text/html; charset=utf-8")
            super().do_GET()

        def do_POST(self) -> None:  # noqa: N802
            # The custom header can't be sent by other websites without permission (CORS).
            if self.path != "/api/update" or self.headers.get("X-Coach") != "1":
                return self._send(b"{}", "application/json", 403)
            coach.update()
            self._status()

        def end_headers(self) -> None:
            self.send_header("Cache-Control", "no-cache")
            super().end_headers()

        def log_message(self, *_a) -> None:  # keep the window readable
            pass

    return Handler


class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = os.name != "nt"  # on Windows it would let two copies share the port


def _already_running(url: str) -> bool:
    try:
        with urllib.request.urlopen(url + "api/status", timeout=2) as r:
            return json.load(r).get("local") is True
    except (OSError, ValueError, AttributeError):
        return False


def _lan_ip() -> str:
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        try:
            s.connect(("192.0.2.1", 9))  # sends nothing; just picks the outgoing interface
            return s.getsockname()[0]
        except OSError:
            return "127.0.0.1"


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--user", default=os.environ.get("CHESS_CHESSCOM_USERNAME", "Rotemtoem"))
    ap.add_argument("--max", type=int, default=60, help="how many recent games to fetch")
    ap.add_argument("--port", type=int, default=8770)
    ap.add_argument("--lan", action="store_true", help="let other devices on your network open it (your phone)")
    ap.add_argument("--no-open", action="store_true", help="don't open the browser")
    ap.add_argument("--no-seed", action="store_true", help="analyse everything here, don't reuse published reviews")
    args = ap.parse_args()

    url = f"http://127.0.0.1:{args.port}/"
    if _already_running(url):
        print(f"Chess Coach is already running: {url}")
        if not args.no_open:
            webbrowser.open(url)
        return 0
    coach = Coach(os.path.join(build_site.ROOT, ".site-local"), os.path.join(build_site.ROOT, ".site-cache"),
                  args.user, args.max, "" if args.no_seed else PUBLISHED)
    try:
        server = Server(("0.0.0.0" if args.lan else "127.0.0.1", args.port), make_handler(coach))
    except OSError as exc:
        print(f"Can't use port {args.port} ({exc}). Try --port {args.port + 1}.", file=sys.stderr)
        return 1
    print(f"Chess Coach: {url}   (keep this window open; close it to quit)")
    if args.lan:
        print(f"On your phone (same Wi-Fi): http://{_lan_ip()}:{args.port}/")
    coach.update()  # look for new games right away
    if not args.no_open:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        coach.stop()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
