@echo off
setlocal
cd /d "%~dp0"
set "PYTHONUTF8=1"
if exist "%LocalAppData%\Python\pythoncore-3.14-64\python.exe" (
 "%LocalAppData%\Python\pythoncore-3.14-64\python.exe" keepalive.py
) else (
 py -3 keepalive.py
)
pause
