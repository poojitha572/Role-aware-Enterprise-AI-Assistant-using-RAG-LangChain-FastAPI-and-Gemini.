@echo off
setlocal
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
  echo Python environment not found. Run setup.bat first.
  pause
  exit /b 1
)
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Install Node.js 22.5+ first.
  pause
  exit /b 1
)
echo Starting Company AI Assistant...
echo Open http://localhost:3001 in your browser.
call npm start
pause
