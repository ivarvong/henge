#!/usr/bin/env bash
# review.sh — pull screenshots of the live henge.nyc via Cloudflare
# Browser Rendering. Default: capture all four canonical viewports
# (mobile, tablet, desktop, wide) of the home page; saves PNGs to
# /tmp/henge-review/. Claude reads the PNGs and reviews the live
# site at each breakpoint.
#
# Usage:
#   scripts/review.sh                       # home, all four viewports
#   scripts/review.sh /health               # custom path
#   scripts/review.sh / mobile              # just one viewport
#   scripts/review.sh / desktop             # ditto
#   scripts/review.sh / wide                # ditto
#   scripts/review.sh / tablet              # ditto
#
# Per CLAUDE.md: visual review is non-optional after every deploy that
# touches anything user-visible, and "all four" is the default because
# the wide-viewport bugs hide from a desktop-only check.

set -euo pipefail

PATH_ARG="${1:-/}"
MODE="${2:-all}"            # all | mobile | tablet | desktop | wide
ORIGIN="https://henge.nyc"
OUT_DIR="/tmp/henge-review"
# When a label override is set, that's the screenshot filename
# regardless of viewport mode — useful for distinguishing
# /survey?street=w42 from /survey?street=w23 in the same dir.
LABEL_OVERRIDE="${3:-}"

# /screenshot is auth-gated. Set ADMIN_KEY in env (matches the
# Wrangler secret of the same name set via `wrangler secret put`).
# Without it, the endpoint refuses 401.
if [[ -z "${ADMIN_KEY:-}" ]]; then
  echo "ADMIN_KEY env not set; /screenshot is auth-gated." >&2
  echo "Run: export ADMIN_KEY=\$(wrangler secret list 2>/dev/null | …)" >&2
  echo "Or set it in your shell profile." >&2
  exit 1
fi

mkdir -p "$OUT_DIR"

# URL-encode the path so query params (?street=w42&corner=NE) survive
# being nested inside ?path=... on the /screenshot URL.
url_encode() {
  python3 -c "import urllib.parse, sys; print(urllib.parse.quote(sys.argv[1], safe=''))" "$1"
}

shot() {
  local label="$1" w="$2" h="$3"
  if [[ -n "$LABEL_OVERRIDE" ]]; then
    label="${LABEL_OVERRIDE}"
  fi
  local out="${OUT_DIR}/${label}.png"
  local encoded_path
  encoded_path="$(url_encode "$PATH_ARG")"
  local q="path=${encoded_path}&w=${w}&h=${h}&full=1"
  echo "  ${label}: ${w}x${h} ${PATH_ARG} → ${out}"
  curl -fsSL --max-time 30 \
    -H "x-admin-key: ${ADMIN_KEY}" \
    "${ORIGIN}/screenshot?${q}" -o "$out"
  printf "    %s (%s bytes)\n" \
    "$(file -b "$out" | head -c 80)" \
    "$(wc -c < "$out" | tr -d ' ')"
}

echo "==> capturing ${ORIGIN}${PATH_ARG}"

case "$MODE" in
  mobile)  shot "mobile"  390  844 ;;
  tablet)  shot "tablet"  768 1024 ;;
  desktop) shot "desktop" 1440 900 ;;
  wide)    shot "wide"    1680 1000 ;;
  all|*)
    shot "mobile"  390  844
    shot "tablet"  768 1024
    shot "desktop" 1440 900
    shot "wide"    1680 1000
    ;;
esac

echo "==> done. Read the PNGs to review:"
ls -1 "${OUT_DIR}/"*.png 2>/dev/null | sed 's/^/    /'
