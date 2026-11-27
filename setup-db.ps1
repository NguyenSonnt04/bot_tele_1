$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

Write-Host "=== Bot Telegram Platform - Setup Database ===" -ForegroundColor Cyan

if (-not (Test-Path ".env")) {
  Copy-Item ".env.example" ".env"
  Write-Host "[!] Da tao file .env tu .env.example. Hay dien mat khau PostgreSQL vao DATABASE_URL roi chay lai." -ForegroundColor Yellow
  exit 1
}

$envLines = Get-Content ".env"
$dbUrlLine = $envLines | Where-Object { $_ -match "^DATABASE_URL=" } | Select-Object -First 1
if (-not $dbUrlLine -or $dbUrlLine -match "YOUR_POSTGRES_PASSWORD") {
  Write-Host "[!] Hay dien dung DATABASE_URL (thay YOUR_POSTGRES_PASSWORD) trong file .env truoc." -ForegroundColor Yellow
  exit 1
}

# Parse postgres credentials to auto-create database if missing
$dbUrl = ($dbUrlLine -replace "^DATABASE_URL=", "").Trim().Trim('"').Trim("'")
$pgBin = Get-ChildItem "C:\Program Files\PostgreSQL\*\bin\psql.exe" -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty FullName

if ($pgBin -and $dbUrl -match "^postgresql://([^:]+):([^@]+)@([^:/]+):(\d+)/([^?]+)") {
  $pgUser = $Matches[1]
  $pgPass = [System.Uri]::UnescapeDataString($Matches[2])
  $pgHost = $Matches[3]
  $pgPort = $Matches[4]
  $pgDb   = $Matches[5]

  $env:PGPASSWORD = $pgPass
  $exists = & $pgBin -h $pgHost -p $pgPort -U $pgUser -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname='$pgDb'" 2>$null
  if ($exists -ne "1") {
    Write-Host "[*] Creating database '$pgDb'..." -ForegroundColor Cyan
    & $pgBin -h $pgHost -p $pgPort -U $pgUser -d postgres -c "CREATE DATABASE `"$pgDb`";"
  } else {
    Write-Host "[OK] Database '$pgDb' da ton tai." -ForegroundColor Green
  }
  Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
}

Write-Host "[*] Running Prisma generate, db push, triggers & seed..." -ForegroundColor Cyan
npm run db:setup

Write-Host "[OK] Hoan tat khoi tao Database! Bay gio chay .\start.ps1 hoac npm run dev de khoi dong." -ForegroundColor Green
