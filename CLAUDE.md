# Tintin's AI Chess Analysis (chess-review-mcp)

Local chess review tool: PGN -> Stockfish analysis -> mistakes explained in words. Runs as an
MCP server for Claude Code (`chess`, registered in `.mcp.json`) and as a FastAPI web board, both in
one Python process sharing one engine pool and one review session.

## Commands
- Set up / repair environment: `uv sync` (add `--extra dev` for pytest)
- Self-check: `uv run python -m server.doctor`
- Run tests: `uv run --extra dev pytest`
- Web board for a PGN: `uv run python scripts/run_web.py <file.pgn> white|black`
- Coach website locally, with a "Get new games" button: `uv run python scripts/run_coach.py`
  (`--lan` for phone access; `Chess Coach.bat` on Windows)
- MCP server (normally launched by Claude Code): `uv run python -m server.mcp_server`
  — also serves the board at http://127.0.0.1:8765

## Layout
- `server/mcp_server.py` — MCP tools: analyze_game, fetch_games, fetch_game, get_engine_line,
  goto_mistake, get_player_profile, next_puzzle, solve_puzzle
- `server/core/` — engine, game analysis, history/profile, Lichess & Chess.com clients, puzzles,
  settings, LLM backends (Claude CLI bridge, Anthropic API, local LLM)
- `server/web/` — FastAPI app and routes for the board
- `frontend/` — no-build vanilla JS board (vendored chessground/chess.js); shipped into the wheel
  as `server/_frontend`
- `site/` — the static coach website (GitHub Pages): `app.js` router/home/games/openings, `train.js`
  trainer, `play.js` vs computer, `progress.js`, `engine.js` in-browser Stockfish; built by
  `scripts/build_site.py`, deployed by `.github/workflows/coach-site.yml`
- `scripts/` — launcher helpers, Stockfish download, build scripts

## Notes
- Windows machine. Stockfish lives at
  `%APPDATA%\Tintin AI Chess Analysis\data\engine\stockfish.exe` (auto-detected).
- User data (history, analysis cache, settings incl. username) lives in the per-user app-data
  folder, not the repo; set username via the board's Settings or `server.core.settings.update`.
- In-browser "why?" chat shells out to `claude -p`; needs the `claude` CLI on PATH.
