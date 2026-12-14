@echo off
chcp 65001 >nul
cd /d "%~dp0"
if not exist "dist-pwa\index.html" (
  call npm run build:all
)
node scripts\serve-pwa.mjs
pause
