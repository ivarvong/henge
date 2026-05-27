#!/usr/bin/env bash
# smoke.sh — verify a henge.nyc deploy is live and serving the expected commit.
#
# Usage:
#   scripts/smoke.sh                              # against https://henge.nyc
#   scripts/smoke.sh https://staging.example.com  # against a custom URL
#   scripts/smoke.sh https://henge.nyc <sha>      # also assert SHA match
#
# Exits non-zero on any contract violation. Used as the final CI gate on
# every main push (see .github/workflows/ci.yml).

set -euo pipefail

URL="${1:-https://henge.nyc}"
EXPECTED_SHA="${2:-}"

echo "smoke: ${URL}/health"

resp="$(curl -fsSL --max-time 15 "${URL}/health")"
echo "$resp" | jq . || { echo "::error::not valid JSON"; echo "$resp"; exit 1; }

actual_sha="$(echo "$resp" | jq -r .sha)"
amnh_count="$(echo "$resp" | jq -r .amnh_2026_count)"
next_iso="$(echo "$resp" | jq -r .next_event_iso)"
engine="$(echo "$resp" | jq -r .engine)"

fail=0

if [[ "$amnh_count" != "4" ]]; then
  echo "::error::amnh_2026_count expected 4, got ${amnh_count}"
  fail=1
fi

if [[ -z "$next_iso" || "$next_iso" == "null" ]]; then
  echo "::error::next_event_iso is null — engine returned no upcoming event"
  fail=1
fi

if [[ "$engine" == "null" || -z "$engine" ]]; then
  echo "::error::engine field missing — /health contract broken"
  fail=1
fi

if [[ -n "$EXPECTED_SHA" ]]; then
  short_expected="${EXPECTED_SHA:0:40}"
  if [[ "$actual_sha" != "$short_expected" && "$actual_sha" != "${EXPECTED_SHA:0:7}" ]]; then
    echo "::error::SHA mismatch — expected ${short_expected}, got ${actual_sha}"
    echo "  (the deploy hasn't propagated, or CI deployed a different commit)"
    fail=1
  fi
fi

if [[ "$fail" != "0" ]]; then
  exit 1
fi

echo "smoke: OK"
echo "  sha=${actual_sha}"
echo "  amnh_2026_count=${amnh_count}"
echo "  next=${next_iso}"
