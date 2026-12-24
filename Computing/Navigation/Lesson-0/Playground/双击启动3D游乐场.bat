@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo Starting AIMROBOTICS 3D Navigation Playground...

node -v >nul 2>&1
if not errorlevel 1 (
  echo [Node.js detected] Launching server.js...
  node server.js
  goto :done
)

python --version >nul 2>&1
if not errorlevel 1 (
  echo [Python detected] Launching server.py...
  python server.py
  goto :done
)

py -3 --version >nul 2>&1
if not errorlevel 1 (
  echo [Python Launcher detected] Launching server.py...
  py -3 server.py
  goto :done
)

echo.
echo [ERROR] Neither Node.js nor Python 3 was found on this PC.
echo Please install Node.js (https://nodejs.org) or Python 3 (https://python.org),
echo or open index.html using VS Code Live Server.

:done
pause
