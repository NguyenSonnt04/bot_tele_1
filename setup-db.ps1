$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

Write-Host "=== Bot Telegram Platform - Setup Database ===" -ForegroundColor Cyan
node scripts/pg-local.mjs ensure
npm run db:setup
Write-Host "[OK] Hoan tat khoi tao Database! Bay gio nhap dup start.bat hoac chay npm run dev de khoi dong." -ForegroundColor Green
