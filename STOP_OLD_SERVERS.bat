@echo off
setlocal
title Stop Simple PDF highlights servers
echo Closing old Simple PDF highlights background servers...
powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match 'start_pdf_retter\.py' } | ForEach-Object { try { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue; Write-Host ('Stopped process ' + $_.ProcessId) } catch {} }"
echo Done. Press any key to close.
pause >nul
