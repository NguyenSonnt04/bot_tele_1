param(
  [switch]$SetupDb,
  [switch]$NoStopDb
)

$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

function Test-WebFontAssets {
  # Resolve from the web workspace, including dependencies hoisted by npm.
  & node -e "try { for (const file of ['wght.css', 'wght-italic.css']) require.resolve('@fontsource-variable/inter/' + file, { paths: ['./apps/web/src'] }); } catch { process.exit(1); }"
  return $LASTEXITCODE -eq 0
}

if (-not (Test-Path "node_modules")) {
  Write-Host "[*] Installing npm dependencies..." -ForegroundColor Cyan
  & npm.cmd install
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
} elseif (-not (Test-WebFontAssets)) {
  Write-Host "[*] Restoring missing Web Admin font dependencies..." -ForegroundColor Cyan
  & npm.cmd install --workspace @bot/web --no-save --ignore-scripts --prefer-offline --no-audit --no-fund
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

if (-not (Test-WebFontAssets)) {
  Write-Error "Web Admin needs @fontsource-variable/inter (wght.css and wght-italic.css). Check the npm installation."
  exit 1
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
