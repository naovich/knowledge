#!/usr/bin/env bash
set -euo pipefail

tmp="$(mktemp -d)"
pids=()
cleanup() {
  for pid in "${pids[@]}"; do kill "$pid" 2>/dev/null || true; done
  for pid in "${pids[@]}"; do wait "$pid" 2>/dev/null || true; done
  rm -rf "$tmp"
}
trap cleanup EXIT
api_port="${KNOWLEDGE_TEST_API_PORT:-4320}"
web_port="${KNOWLEDGE_TEST_WEB_PORT:-5173}"
s1_port="${KNOWLEDGE_TEST_S1_PORT:-4334}"
mode="${KNOWLEDGE_ACCEPTANCE_MODE:-edge}"

if [ "$mode" = edge ]; then
  KNOWLEDGE_S1_STUB_PORT="$s1_port" node tests/fixtures/s1-stub.mjs >"$tmp/s1.log" 2>&1 &
  pids+=("$!")
elif [ "$mode" != native ]; then
  echo "Expected KNOWLEDGE_ACCEPTANCE_MODE=edge or native." >&2
  exit 2
fi
KNOWLEDGE_API_PORT="$api_port" KNOWLEDGE_WEB_PORT="$web_port" KNOWLEDGE_S1_PORT="$s1_port" KNOWLEDGE_DATA_DIR="$tmp/data"   node apps/api/src/main.ts >"$tmp/api.log" 2>&1 &
pids+=("$!")
KNOWLEDGE_API_ORIGIN="http://127.0.0.1:$api_port"   node apps/web/node_modules/vite/bin/vite.js apps/web --host 127.0.0.1 --port "$web_port" --strictPort >"$tmp/web.log" 2>&1 &
pids+=("$!")

ready() {
  local url="$1"
  for _ in {1..100}; do
    if curl --silent --fail --max-time 1 "$url" >/dev/null; then return 0; fi
    sleep .2
  done
  echo "Test server unavailable: $url" >&2
  for log in "$tmp"/*.log; do tail -15 "$log" >&2; done
  return 1
}
[ "$mode" != edge ] || ready "http://127.0.0.1:$s1_port/health"
ready "http://127.0.0.1:$api_port/api/health"
ready "http://127.0.0.1:$web_port/sources"
KNOWLEDGE_ORIGIN="http://127.0.0.1:$web_port" KNOWLEDGE_API_ORIGIN="http://127.0.0.1:$api_port"   KNOWLEDGE_ACCEPTANCE_MODE="$mode" node tests/acceptance.mjs

if [ "${KNOWLEDGE_ACCEPTANCE_EXTENDED:-0}" = 1 ]; then
  KNOWLEDGE_ORIGIN="http://127.0.0.1:$web_port" KNOWLEDGE_API_ORIGIN="http://127.0.0.1:$api_port" \
    node tests/text-domains.mjs
fi
