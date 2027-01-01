@echo off
REM Chess Coach - double-click launcher (Windows). Opens the coach website from this computer.
REM For your phone too (same Wi-Fi), run it from a terminal as:  "Chess Coach.bat" --lan
cd /d "%~dp0"
set "PATH=%USERPROFILE%\.local\bin;%PATH%"
where uv >nul 2>&1
if errorlevel 1 (
  echo First-time setup, this happens only once...
  set "CHESS_NONINTERACTIVE=1"
  powershell -ExecutionPolicy Bypass -File install.ps1
)
uv run python scripts\run_coach.py %*
if errorlevel 1 pause
