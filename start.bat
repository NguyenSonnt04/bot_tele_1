@echo off
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start.ps1" %*
if errorlevel 1 (
  echo.
  echo [!] Chuong trinh dung do loi. Nhan phim bat ky de dong...
  pause >nul
)
