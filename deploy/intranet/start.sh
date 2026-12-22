#!/usr/bin/env bash
# Start Rendering from an offline intranet bundle built with a Bun single-file executable.
# No Node, pnpm, Bun, node_modules, npm registry or internet access is needed on this machine.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BUNDLE_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
APP_DIR="$BUNDLE_ROOT/app"
SERVER_BIN="$BUNDLE_ROOT/bin/rendering-server"

if [[ ! -x "$SERVER_BIN" ]]; then
  echo "Compiled server binary not found or not executable: $SERVER_BIN" >&2
  exit 1
fi
if [[ ! -f "$APP_DIR/apps/web/dist/index.html" ]]; then
  echo "Built web client not found under $APP_DIR/apps/web/dist" >&2
  exit 1
fi
if [[ ! -f "$APP_DIR/rendering.config.ts" ]]; then
  echo "Configuration not found: $APP_DIR/rendering.config.ts" >&2
  exit 1
fi
if [[ ! -d "$BUNDLE_ROOT/bin/pdfjs/cmaps" ]]; then
  echo "In-process PDF.js data not found: $BUNDLE_ROOT/bin/pdfjs" >&2
  exit 1
fi

export RENDERING_OFFLINE="${RENDERING_OFFLINE:-1}"
if [[ "$RENDERING_OFFLINE" == "1" || "$RENDERING_OFFLINE" == "true" ]]; then
  export PI_OFFLINE="${PI_OFFLINE:-1}"
  export PI_SKIP_VERSION_CHECK="${PI_SKIP_VERSION_CHECK:-1}"
  export DISABLE_TELEMETRY="${DISABLE_TELEMETRY:-1}"
  export DO_NOT_TRACK="${DO_NOT_TRACK:-1}"
fi
if [[ -d "$BUNDLE_ROOT/browser" && -z "${PUPPETEER_CACHE_DIR:-}" ]]; then
  export PUPPETEER_CACHE_DIR="$BUNDLE_ROOT/browser"
fi

echo "Starting Rendering offline bundle (Bun single-file executable)"
echo "App root: $APP_DIR"
exec "$SERVER_BIN" --root "$APP_DIR" "$@"
