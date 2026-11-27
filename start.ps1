param(
  [switch]$SetupDb
)

$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

Write-Host "=== Bot Telegram Platform - Start ===" -ForegroundColor Cyan

if (-not (Test-Path "node_modules")) {
  Write-Host "[*] Installing npm dependencies..." -ForegroundColor Cyan
  npm install
}

node scripts/pg-local.mjs ensure

if ($SetupDb) {
  Write-Host "[*] Running DB setup (generate + push + triggers + seed)..." -ForegroundColor Cyan
  npm run db:setup
}

Write-Host "[*] Launching API (port 3001) + Web Admin (port 5173)..." -ForegroundColor Green
Write-Host "    Web Admin : http://localhost:5173 (admin / Admin@123456)" -ForegroundColor Green
Write-Host "    API Health: http://localhost:3001/api/health" -ForegroundColor Green
Write-Host "    Nhan Ctrl+C de dung API & Web." -ForegroundColor DarkGray
node scripts/dev.mjs
