@echo off
setlocal
cd /d "%~dp0"

netstat -ano | findstr ":3000" | findstr "LISTENING" >nul
if errorlevel 1 (
  start "Clicker Server" cmd /k "cd /d ""%~dp0"" && npm.cmd start"
  timeout /t 2 /nobreak >nul
)

start "" "http://localhost:3000/admin/"
endlocal
