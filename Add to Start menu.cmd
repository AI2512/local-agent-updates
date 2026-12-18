@echo off
rem Add to Start menu.cmd — one double click: build the app when it is not
rem built yet, then put "Nekuro" in the Start menu.
setlocal
cd /d "%~dp0"

if not exist "dist\Local Agent\Nekuro.exe" (
  echo Building Nekuro...
  node scripts\package.mjs
  if errorlevel 1 (
    echo.
    echo The build did not finish. Read the message above.
    pause
    exit /b 1
  )
)

powershell -NoProfile -ExecutionPolicy Bypass -File "scripts\register.ps1"
if errorlevel 1 (
  pause
  exit /b 1
)

echo Nekuro is in the Start menu. Search for Nekuro.
pause