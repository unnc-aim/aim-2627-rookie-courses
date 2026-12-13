@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 正在启动 AIMROBOTICS 3D 导航游乐场（全离线免安装版）...

where node >nul 2>nul
if %errorlevel%==0 (
  echo [检测到 Node.js] 启动本地服务...
  node server.js
  goto :end
)

where python >nul 2>nul
if %errorlevel%==0 (
  echo [检测到 Python] 启动本地 HTTP 服务 http://127.0.0.1:8765/ ...
  start "" "http://127.0.0.1:8765/"
  python -m http.server 8765 --bind 127.0.0.1
  goto :end
)

where py >nul 2>nul
if %errorlevel%==0 (
  echo [检测到 Python Launcher] 启动本地 HTTP 服务 http://127.0.0.1:8765/ ...
  start "" "http://127.0.0.1:8765/"
  py -m http.server 8765 --bind 127.0.0.1
  goto :end
)

echo.
echo [未检测到 Node.js 或 Python]
echo 浏览器安全策略要求通过本地 HTTP 服务打开 3D 网页（不能直接双击 index.html）。
echo 请安装任意一款：Node.js (https://nodejs.org) 或 Python 3 (https://python.org)，
echo 或使用 VS Code 的 Live Server 插件打开本目录中的 index.html。

:end
pause
