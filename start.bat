@echo off
setlocal
cd /d "%~dp0"
title QuantDesk Aegis - Paper Trading Desk

set "PORT=8787"
if not "%QUANTDESK_PORT%"=="" set "PORT=%QUANTDESK_PORT%"

where python >nul 2>nul
if errorlevel 1 (
  echo.
  echo Python was not found. Install Python 3.11 or newer from https://www.python.org/downloads/
  echo Make sure "Add python.exe to PATH" is checked during installation.
  echo.
  pause
  exit /b 1
)

python -c "import pandas, numpy, requests" >nul 2>nul
if errorlevel 1 (
  echo Installing required packages ^(one time^)...
  python -m pip install -r requirements.txt
  if errorlevel 1 (
    echo.
    echo Package installation failed. Check your internet connection and try again.
    pause
    exit /b 1
  )
)

echo.
echo ============================================================
echo   QuantDesk Aegis - paper trading only, no real orders
echo   Dashboard: http://127.0.0.1:%PORT%
echo   Keep this window open. Press Ctrl+C to stop.
echo ============================================================
echo.

python -m quantdesk.cli serve --port %PORT% --open
if errorlevel 1 (
  echo.
  echo The server stopped with an error. If the port is blocked, try another one:
  echo     set QUANTDESK_PORT=8899
  echo and run start.bat again.
  echo.
  pause
)
