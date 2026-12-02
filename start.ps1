param(
  [switch]$SetupDb,
  [switch]$NoStopDb
)

$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

if (-not (Test-Path "node_modules")) {
  Write-Host "[*] Installing npm dependencies..." -ForegroundColor Cyan
  npm install
}

$devArgs = @("scripts/dev.mjs")
if ($SetupDb) {
  $devArgs += "--setup-db"
}
if ($NoStopDb) {
  $devArgs += "--no-stop-db"
}

& node @devArgs
exit $LASTEXITCODE
