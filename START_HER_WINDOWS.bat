@echo off
setlocal
cd /d "%~dp0"
title Simple PDF highlights v18

echo Simple PDF highlights v18
echo ==========================
echo.
echo Closing old Simple PDF highlights background servers, if any...
powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match 'start_pdf_retter\.py' } | ForEach-Object { try { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue } catch {} }" >nul 2>nul

echo Starting from this folder:
echo %cd%
echo.
echo A browser window should open automatically.
echo Keep this window open while using the app.
echo Close this window when you are done.
echo.

where py >nul 2>nul
if %errorlevel%==0 (
  py -3 start_pdf_retter.py
  goto end
)

where python >nul 2>nul
if %errorlevel%==0 (
  python start_pdf_retter.py
  goto end
)

echo Python was not found. Install Python 3 from python.org, then try again.

:end
echo.
echo The app has stopped. Press any key to close this window.
pause >nul
