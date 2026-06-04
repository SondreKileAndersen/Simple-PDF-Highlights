@echo off
setlocal
cd /d "%~dp0"
title Simple PDF highlights v18 DEBUG

echo Simple PDF highlights v18 DEBUG
echo ================================
echo.
echo Folder:
echo %cd%
echo.
echo Python paths:
where py
where python
echo.
echo Existing Simple PDF highlights server processes:
powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match 'start_pdf_retter\.py' } | Select-Object ProcessId, CommandLine | Format-List" 2>nul
echo.
choice /M "Close old Simple PDF highlights background servers before starting"
if errorlevel 2 goto start
powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match 'start_pdf_retter\.py' } | ForEach-Object { try { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue } catch {} }" >nul 2>nul

:start
echo Starting app...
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
echo Python was not found.

:end
echo.
echo Press any key to close this window.
pause >nul
