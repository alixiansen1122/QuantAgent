@echo off
setlocal
cd /d "%~dp0"
set "PYTHONUTF8=1"
if exist "%LocalAppData%\Python\pythoncore-3.14-64\python.exe" (
 "%LocalAppData%\Python\pythoncore-3.14-64\python.exe" server.py --open
) else (
 py -3 server.py --open
)
if errorlevel 1 pause
