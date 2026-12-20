@echo off
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 20 or later is required. See https://nodejs.org/
  pause
  exit /b 1
)
node "%~dp0server.js" --lan --open
if errorlevel 1 pause
