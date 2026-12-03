@echo off
REM TOTKmap map overlay launcher (Electron, borderless + always on top)
REM Pure ASCII content only.
setlocal

set "APP=%~dp0"
set "ELECTRON_RUN_AS_NODE="

if not exist "%APP%node_modules\electron\dist\electron.exe" (
  echo Electron not installed. Run: npm install
  echo in folder: %APP%
  pause
  exit /b 1
)

echo Starting map overlay...
cd /d "%APP%"
start "" "%APP%node_modules\electron\dist\electron.exe" .
