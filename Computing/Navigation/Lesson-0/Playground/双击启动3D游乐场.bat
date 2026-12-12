@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 正在启动 AIMROBOTICS 3D 曼波导航算法游乐场...
node server.js
pause
