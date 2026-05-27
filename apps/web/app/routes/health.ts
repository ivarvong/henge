// /health — the prod verification surface.
//
// One curl proves the entire pipeline: the SHA is the commit deployed,
// the snapshot exists (cron has run on this edge), and the schedule
// of events the page will render is what we expect. The smoke step
// asserts against this endpoint after every deploy.
//
// Reads from KV — same source the home loader uses, so /health and /
// can never disagree about "what's the next event."
//
// Add fields here when a new subsystem ships; never remove. Removing a
// field is a contract break.

import { AMNH_OBSERVER } from "@hengenyc/physics";
import type { Route } from "./+types/health";
import { BUILD_SHA, DEPLOY_AT } from "../lib/build-info";
import { get_snapshot } from "../lib/snapshot";

// /health is a pure-read liveness probe. It must NOT write to KV
// (uptime monitors curling /health rapidly used to trigger background
// rebuilds via the prior inline_fallback path). If KV is missing the
// snapshot, the response is 503 with `snapshot.source = "missing"`
// — visible to the smoke check and any external observer.
//
// Staleness threshold: the cron runs hourly, so a snapshot older than
// ~2 hours indicates cron failure. 7200 sec gives one missed run of
// headroom; 4000 would be more aggressive but the goal here is "loud
// when something is broken," not "alerting on hourly noise."
const STALE_AFTER_SEC = 7200;

export async function loader({ context }: Route.LoaderArgs) {
  const now = new Date();
  const kv = context.cloudflare.env.WEATHER;

  const snap = await get_snapshot(kv);
  if (!snap) {
    return Response.json(
      {
        sha: BUILD_SHA,
        deployed_at: DEPLOY_AT,
        now_utc: now.toISOString(),
        snapshot: { source: "missing" },
        error:
          "snapshot not present in KV; cron may not have run yet on this edge",
      },
      {
        status: 503,
        headers: {
          "cache-control": "no-store",
          "content-type": "application/json; charset=utf-8",
        },
      },
    );
  }
  const age_seconds = Math.max(
    0,
    Math.round(
      (now.getTime() - new Date(snap.generated_at).getTime()) / 1000,
    ),
  );
  if (age_seconds > STALE_AFTER_SEC) {
    return Response.json(
      {
        sha: BUILD_SHA,
        deployed_at: DEPLOY_AT,
        now_utc: now.toISOString(),
        snapshot: {
          source: "kv",
          generated_at: snap.generated_at,
          age_seconds,
        },
        error: `snapshot is ${age_seconds}s old (threshold ${STALE_AFTER_SEC}s); hourly cron may have stalled`,
      },
      {
        status: 503,
        headers: {
          "cache-control": "no-store",
          "content-type": "application/json; charset=utf-8",
        },
      },
    );
  }

  const events_2026 = snap.all_this_year.filter(
    (e) => new Date(e.datetime_utc).getUTCFullYear() === 2026,
  );

  return Response.json(
    {
      sha: BUILD_SHA,
      deployed_at: DEPLOY_AT,
      now_utc: now.toISOString(),
      amnh_2026_count: events_2026.length,
      next_event_iso: snap.next_event_iso,
      snapshot: {
        source: "kv",
        generated_at: snap.generated_at,
        age_seconds,
      },
      observer: {
        lat: AMNH_OBSERVER.lat,
        lon: AMNH_OBSERVER.lon,
        vantage: "5th Avenue at 42nd Street (AMNH-canonical)",
      },
      engine:
        "astronomy-engine VSOP87+ELP2000-82B; Saemundsson refraction at standard atmosphere",
    },
    {
      headers: {
        "cache-control": "no-store",
        "content-type": "application/json; charset=utf-8",
      },
    },
  );
}
