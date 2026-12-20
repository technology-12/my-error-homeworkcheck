@echo off
cd /d "%~dp0"
runtime\python.exe -I -B -X utf8 app\selftest.py
if errorlevel 1 (echo FAILED - please keep a screenshot of this window.) else (echo All checks passed.)
pause
