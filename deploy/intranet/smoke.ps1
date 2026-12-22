# Verify the offline bundle contents before starting the service on Windows.
$ErrorActionPreference = 'Stop'

$BundleRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$AppDir = Join-Path $BundleRoot 'app'
$ServerBin = Join-Path $BundleRoot 'bin\rendering-server.exe'

function Fail([string]$Message) {
  Write-Error "FAIL: $Message"
  exit 1
}

if (-not (Test-Path -LiteralPath $ServerBin)) { Fail "missing executable server binary: $ServerBin" }
if ((Get-Item -LiteralPath $ServerBin).Length -lt 1000000) { Fail "server binary is unexpectedly small" }
if (-not (Test-Path -LiteralPath (Join-Path $AppDir 'apps\web\dist\index.html'))) { Fail "missing built web client: app\apps\web\dist\index.html" }
if (-not (Test-Path -LiteralPath (Join-Path $AppDir 'rendering.config.ts'))) { Fail "missing configuration: app\rendering.config.ts" }
if (-not (Test-Path -LiteralPath (Join-Path $AppDir 'config\workflows\page.yaml'))) { Fail "missing product config" }
if (-not (Test-Path -LiteralPath (Join-Path $AppDir 'config\workflows\documents.yaml'))) { Fail "missing documents workflow config" }
$BinDir = Join-Path $BundleRoot 'bin'
if (-not (Test-Path -LiteralPath (Join-Path $BinDir 'photon_rs_bg.wasm'))) { Fail "missing image-tool runtime: bin\photon_rs_bg.wasm" }
foreach ($PdfjsDir in @('cmaps', 'standard_fonts')) {
  if (-not (Test-Path -LiteralPath (Join-Path $BinDir "pdfjs\$PdfjsDir"))) { Fail "missing in-process PDF.js data: bin\pdfjs\$PdfjsDir" }
}

Write-Host "Server binary: OK ($([Math]::Round((Get-Item -LiteralPath $ServerBin).Length / 1MB, 1)) MiB)"
Write-Host "PDF.js data and image-tool wasm: OK"
Write-Host "Built client: OK"
Write-Host "Product config: OK"

if (-not [string]::IsNullOrWhiteSpace($env:PUPPETEER_EXECUTABLE_PATH)) {
  if (-not (Test-Path -LiteralPath $env:PUPPETEER_EXECUTABLE_PATH)) {
    Fail "PUPPETEER_EXECUTABLE_PATH does not exist: $($env:PUPPETEER_EXECUTABLE_PATH)"
  }
  Write-Host "Browser executable: $($env:PUPPETEER_EXECUTABLE_PATH)"
} else {
  $CacheDir = if (-not [string]::IsNullOrWhiteSpace($env:PUPPETEER_CACHE_DIR)) { $env:PUPPETEER_CACHE_DIR } else { Join-Path $BundleRoot 'browser' }
  $Browser = Get-ChildItem -LiteralPath $CacheDir -Recurse -File -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -in @('chrome-headless-shell.exe', 'chrome-headless-shell') } |
    Select-Object -First 1
  if (-not $Browser) { Fail "chrome-headless-shell not found in $CacheDir" }
  Write-Host "Browser cache: $CacheDir"
}

if ([string]::IsNullOrWhiteSpace($env:RENDERING_ADMIN_TOKEN) -and [string]::IsNullOrWhiteSpace($env:RENDERING_SSO_HEADER)) {
  Write-Warning "RENDERING_ADMIN_TOKEN and RENDERING_SSO_HEADER are unset; set one before exposing the server through a reverse proxy"
}

Write-Host "Offline smoke check passed."
