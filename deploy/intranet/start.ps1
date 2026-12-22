# Start Rendering from an offline intranet bundle built with a Bun single-file executable.
# No Node, pnpm, Bun, node_modules, npm registry or internet access is needed on this machine.
$ErrorActionPreference = 'Stop'

$BundleRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$AppDir = Join-Path $BundleRoot 'app'
$ServerBin = Join-Path $BundleRoot 'bin\rendering-server.exe'
if (-not (Test-Path -LiteralPath $ServerBin)) {
  throw "Compiled server binary not found: $ServerBin"
}
if (-not (Test-Path -LiteralPath (Join-Path $AppDir 'apps\web\dist\index.html'))) {
  throw "Built web client not found under $AppDir\apps\web\dist"
}
if (-not (Test-Path -LiteralPath (Join-Path $AppDir 'rendering.config.ts'))) {
  throw "Configuration not found: $AppDir\rendering.config.ts"
}
if (-not (Test-Path -LiteralPath (Join-Path $BundleRoot 'bin\pdfjs\cmaps'))) {
  throw "In-process PDF.js data not found: $BundleRoot\bin\pdfjs"
}

function Set-DefaultEnv([string]$Name, [string]$Value) {
  if ([string]::IsNullOrWhiteSpace([Environment]::GetEnvironmentVariable($Name, 'Process'))) {
    [Environment]::SetEnvironmentVariable($Name, $Value, 'Process')
  }
}

Set-DefaultEnv 'RENDERING_OFFLINE' '1'
if ($env:RENDERING_OFFLINE -eq '1' -or $env:RENDERING_OFFLINE -eq 'true') {
  Set-DefaultEnv 'PI_OFFLINE' '1'
  Set-DefaultEnv 'PI_SKIP_VERSION_CHECK' '1'
  Set-DefaultEnv 'DISABLE_TELEMETRY' '1'
  Set-DefaultEnv 'DO_NOT_TRACK' '1'
}
$BrowserDir = Join-Path $BundleRoot 'browser'
if ((Test-Path -LiteralPath $BrowserDir) -and [string]::IsNullOrWhiteSpace($env:PUPPETEER_CACHE_DIR)) {
  $env:PUPPETEER_CACHE_DIR = $BrowserDir
}

Write-Host 'Starting Rendering offline bundle (Bun single-file executable)'
Write-Host "App root: $AppDir"
& $ServerBin --root $AppDir @args
exit $LASTEXITCODE
