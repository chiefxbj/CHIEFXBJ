@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 正在启动 AR 识别福字自动搭配春联演示服务...
start "" http://localhost:8080
node server.js
pause
