#!/usr/bin/env bash
# Verify the offline bundle contents before starting the service on an intranet host.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BUNDLE_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
APP_DIR="$BUNDLE_ROOT/app"
SERVER_BIN="$BUNDLE_ROOT/bin/rendering-server"

fail() { echo "FAIL: $*" >&2; exit 1; }

[[ -x "$SERVER_BIN" ]] || fail "missing executable server binary: $SERVER_BIN"
[[ -s "$SERVER_BIN" ]] || fail "server binary is empty: $SERVER_BIN"
[[ -f "$APP_DIR/apps/web/dist/index.html" ]] || fail "missing built web client: apps/web/dist/index.html"
[[ -f "$APP_DIR/rendering.config.ts" ]] || fail "missing configuration: rendering.config.ts"
[[ -f "$APP_DIR/config/workflows/page.yaml" ]] || fail "missing product config"
[[ -f "$APP_DIR/config/workflows/documents.yaml" ]] || fail "missing documents workflow config"
BIN_DIR="$BUNDLE_ROOT/bin"
[[ -f "$BIN_DIR/photon_rs_bg.wasm" ]] || fail "missing image-tool runtime: bin/photon_rs_bg.wasm"
for DATA_DIR in cmaps standard_fonts; do
  [[ -d "$BIN_DIR/pdfjs/$DATA_DIR" ]] || fail "missing in-process PDF.js data: bin/pdfjs/$DATA_DIR"
done

echo "Server binary: OK ($(wc -c < "$SERVER_BIN") bytes)"
echo "PDF.js data and image-tool wasm: OK"
echo "Built client: OK"
echo "Product config: OK"

if [[ -n "${PUPPETEER_EXECUTABLE_PATH:-}" ]]; then
  [[ -x "$PUPPETEER_EXECUTABLE_PATH" ]] || fail "PUPPETEER_EXECUTABLE_PATH is not executable: $PUPPETEER_EXECUTABLE_PATH"
  echo "Browser executable: $PUPPETEER_EXECUTABLE_PATH"
elif [[ -n "${PUPPETEER_CACHE_DIR:-}" || -d "$BUNDLE_ROOT/browser" ]]; then
  CACHE_DIR="${PUPPETEER_CACHE_DIR:-$BUNDLE_ROOT/browser}"
  if find "$CACHE_DIR" -type f \( -name chrome-headless-shell -o -name chrome-headless-shell.exe \) 2>/dev/null | grep -q .; then
    echo "Browser cache: $CACHE_DIR"
  else
    fail "chrome-headless-shell not found in $CACHE_DIR"
  fi
else
  fail "no browser configured; set PUPPETEER_EXECUTABLE_PATH or PUPPETEER_CACHE_DIR"
fi

if [[ -z "${RENDERING_ADMIN_TOKEN:-}" && -z "${RENDERING_SSO_HEADER:-}" ]]; then
  echo "WARN: RENDERING_ADMIN_TOKEN and RENDERING_SSO_HEADER are unset; set one before exposing the server through a reverse proxy"
fi

echo "Offline smoke check passed."
