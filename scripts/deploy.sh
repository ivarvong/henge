#!/usr/bin/env bash
# deploy.sh — local break-glass deploy path.
#
# The normal loop is `.github/workflows/ci.yml`: open a PR, gates run,
# merge to main, the deploy job builds + deploys + verifies prod. Use
# this script only when GitHub Actions is unavailable and you need to
# get a fix to henge.nyc directly from a session.
#
# Sequence (kept in lockstep with the workflow's deploy job — when one
# changes, the other should too):
#   1. Refuse if working tree is dirty (prod must correspond to a real
#      commit so the SHA assertion is meaningful)
#   2. Physics + ui tests (AMNH gate, sanity, geometry invariants)
#   3. Python cross-check (TS engine vs Skyfield + JPL DE440)
#   4. Snapshot cross-field invariants
#   5. Typecheck across workspaces
#   6. Build + wrangler deploy with VITE_BUILD_SHA / VITE_DEPLOY_AT
#   7. Force snapshot rebuild + wait for edge propagation
#   8. Smoke https://henge.nyc with SHA assertion
#   9. Closed-loop page-state checks against prod
#
# Exits non-zero on any failure. Don't run wrangler deploy by hand —
# you'll skip the gates and the SHA assertion.

set -euo pipefail

cd "$(git rev-parse --show-toplevel)"

step() { printf "\n\033[1;34m==> %s\033[0m\n" "$*"; }
ok()   { printf "\033[1;32m✓ %s\033[0m\n" "$*"; }
die()  { printf "\033[1;31m✗ %s\033[0m\n" "$*" >&2; exit 1; }

# ---------- 1. clean tree
if ! git diff-index --quiet HEAD --; then
  printf "\033[1;31m✗ working tree is dirty\033[0m — commit or stash before deploying\n" >&2
  git status --short
  exit 1
fi

if [[ -n "$(git ls-files --others --exclude-standard)" ]]; then
  printf "\033[1;33m! untracked files present — they will NOT be deployed:\033[0m\n" >&2
  git ls-files --others --exclude-standard | sed 's/^/    /'
fi

SHA="$(git rev-parse HEAD)"
SHORT="$(git rev-parse --short=7 HEAD)"
DEPLOY_AT="$(date -u +%FT%TZ)"
BRANCH="$(git rev-parse --abbrev-ref HEAD)"

step "deploying ${SHORT} from ${BRANCH} at ${DEPLOY_AT}"

# ---------- 2. physics + ui tests
step "physics tests (AMNH gate + sanity) + ui geometry invariants"
npm test -w @hengenyc/physics -w @hengenyc/ui
ok "tests green"

# ---------- 3. python cross-check
# Dumps TS engine positions at canonical instants, then asserts they
# agree with Skyfield (JPL DE440) within 0.02° on geometric altitude
# + azimuth. Catches drift in the underlying VSOP87 implementation
# that the AMNH test can't see.
step "python cross-check (TS engine vs Skyfield/DE440)"
npm run check:python
ok "engine matches JPL ground truth"

# ---------- 4. snapshot invariants
# Walks every cross-field invariant in the snapshot the page reads
# from KV: next_event index consistency, scrubber array vs AMNH
# dates, today_az_deg vs scrubber, alignment frame az = grid bearing,
# week_sunsets ISO ↔ date_short, every event's stored alt matches
# engine recompute. Catches the class of bug where two display claims
# derived from the same snapshot silently disagree.
step "snapshot invariants"
npx tsx scripts/check_snapshot_invariants.ts
ok "every snapshot field cross-checks"

# ---------- 5. typecheck
step "typecheck"
npm run typecheck
ok "typecheck green"

# ---------- 6. build + deploy
step "build + wrangler deploy"
(
  cd apps/web
  VITE_BUILD_SHA="$SHA" VITE_DEPLOY_AT="$DEPLOY_AT" npm run deploy
)
ok "wrangler reported deploy success"

# ---------- 7. force a fresh snapshot + wait for edge propagation
# Snapshot-shape changes only take effect once the snapshot is rebuilt
# (it's cron-written, hourly), so delete the cached copy — the next
# request cold-builds it with the just-deployed code. Then poll until
# the new SHA is serving a fresh (source=kv) snapshot. Replaces a fixed
# 10s sleep that could race propagation and false-fail the smoke.
step "force snapshot rebuild + wait for edge propagation"
WEATHER_KV_ID="165ff8a3aaf54c6ea3c207ed0ceedd14"  # WEATHER ns — see apps/web/wrangler.jsonc
( cd apps/web && npx wrangler kv key delete "snapshot:v1" --namespace-id="$WEATHER_KV_ID" --remote >/dev/null 2>&1 ) || true

deadline=$(( SECONDS + 90 ))
propagated=0
while (( SECONDS < deadline )); do
  curl -fsS -o /dev/null --max-time 15 "https://henge.nyc/" 2>/dev/null || true   # cold-build trigger
  health="$(curl -sS --max-time 15 "https://henge.nyc/health" 2>/dev/null || true)"
  if grep -q "$SHA" <<<"$health" && grep -q '"source":"kv"' <<<"$health"; then
    propagated=1
    ok "edge serving ${SHORT} with a fresh snapshot"
    break
  fi
  sleep 5
done
[[ "$propagated" == "1" ]] || die "edge did not serve ${SHORT} with a fresh snapshot within 90s"

# ---------- 8. smoke prod
step "smoke https://henge.nyc"
scripts/smoke.sh https://henge.nyc "$SHA"

# ---------- 9. closed-loop page-state checks against prod
# Curls /, /?day=N for a dozen values, parses the embedded page-state
# JSON, and asserts that every URL-driven view-model value is what
# the snapshot + URL contract says it should be. Catches the family
# of bugs where the chart silently disagrees with the published times.
step "closed-loop page-state checks against prod"
BASE_URL=https://henge.nyc npx tsx scripts/check_page_state.ts
ok "every URL-driven view-model assertion holds"

printf "\n\033[1;32m✓ deploy verified — %s live at https://henge.nyc\033[0m\n" "$SHORT"
