param(
  [switch]$SetupDb
)

$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

Write-Host "=== Bot Telegram Platform - Start ===" -ForegroundColor Cyan

if (-not (Test-Path ".env")) {
  Copy-Item ".env.example" ".env"
  Write-Host "[!] Da tao file .env tu .env.example." -ForegroundColor Yellow
  Write-Host "    Hay mo file .env va dien dung mat khau PostgreSQL vao DATABASE_URL, sau do chay lai." -ForegroundColor Yellow
  exit 1
}

$envText = Get-Content ".env" -Raw
if ($envText -match "YOUR_POSTGRES_PASSWORD") {
  Write-Host "[!] Ban chua thay YOUR_POSTGRES_PASSWORD trong file .env!" -ForegroundColor Yellow
  Write-Host "    Mo file .env dien mat khau PostgreSQL roi chay lai start.ps1." -ForegroundColor Yellow
  exit 1
}

if (-not (Test-Path "node_modules")) {
  Write-Host "[*] Installing npm dependencies..." -ForegroundColor Cyan
  npm install
}

if ($SetupDb) {
  Write-Host "[*] Running DB setup (generate + push + triggers + seed)..." -ForegroundColor Cyan
  npm run db:setup
}

Write-Host "[*] Launching API (port 3001) + Web Admin (port 5173)..." -ForegroundColor Green
Write-Host "    Web Admin: http://localhost:5173 (admin / Admin@123456)" -ForegroundColor Green
Write-Host "    API Health: http://localhost:3001/api/health" -ForegroundColor Green
Write-Host "    Nhan Ctrl+C de dung ca 2 tien trinh." -ForegroundColor DarkGray
node scripts/dev.mjs
