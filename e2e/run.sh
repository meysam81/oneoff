#!/usr/bin/env bash
# Boots OneOff on a fresh, throwaway database and runs the given Playwright
# spec against it. `bun run store` uses it. Needs go and bun; set
# PLAYWRIGHT_BROWSERS_PATH on NixOS. STORE_PORT picks the port (default 18080).
set -euo pipefail
cd "$(dirname "$0")/.."

work=$(mktemp -d)
pid=
cleanup() {
  # The server waits for running jobs before it exits, so do not wait for it.
  if [ -n "$pid" ]; then kill -KILL -- "-$pid" 2>/dev/null || true; fi
  rm -rf "$work"
}
trap cleanup EXIT

port=${STORE_PORT:-18080}

# The UI has its API address baked in at build time (default :8080), so build it for this port.
VITE_API_BASE_URL="http://localhost:$port/api" bun run build >"$work/build.log" 2>&1
CGO_ENABLED=0 go build -o "$work/oneoff" .

# A server already on the port would be tested instead of the fresh one.
if curl -fsS "http://localhost:$port/health" >/dev/null 2>&1; then
  echo "port $port is already in use: set STORE_PORT" >&2
  exit 1
fi

# Run from the repo root: the server reads ./migrations from the working directory.
DB_PATH="$work/oneoff.db" PORT="$port" WORKERS_COUNT=4 METRICS_ENABLED=false \
  setsid "$work/oneoff" serve >"$work/server.log" 2>&1 &
pid=$!
for _ in $(seq 50); do
  curl -fsS "http://localhost:$port/health" >/dev/null 2>&1 && break
  sleep 0.2
done
curl -fsS "http://localhost:$port/health" >/dev/null || { cat "$work/server.log"; exit 1; }

ONEOFF_URL="http://localhost:$port" bunx playwright test "$@"
