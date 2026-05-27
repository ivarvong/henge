import { createRequestHandler } from "react-router";
import { rebuild_snapshot } from "../app/lib/snapshot";

declare module "react-router" {
  export interface AppLoadContext {
    cloudflare: {
      env: Env;
      ctx: ExecutionContext;
    };
  }
}

const requestHandler = createRequestHandler(
  () => import("virtual:react-router/server-build"),
  import.meta.env.MODE,
);

export default {
  async fetch(request, env, ctx) {
    return requestHandler(request, {
      cloudflare: { env, ctx },
    });
  },

  // Scheduled trigger (see wrangler.jsonc triggers.crons). Hourly:
  //   1. rebuild the page snapshot (events, today, horizon panel,
  //      week sunsets) into WEATHER KV under snapshot:v1
  //
  // The request path reads this pre-computed JSON; it never runs the
  // engine.
  //
  // Observability: the step emits a single structured-JSON log line
  // (event, outcome, duration_ms, plus job-specific fields). Workers
  // Logs picks these up as queryable records. The combination of
  // `/health` (503 on stale snapshot) + these logs is the cron's
  // observability surface.
  async scheduled(event, env, ctx) {
    const cron_started_at = Date.now();
    ctx.waitUntil(
      time_and_log("cron.snapshot_rebuild", () =>
        rebuild_snapshot(env.WEATHER).then((s) => ({
          events_this_year: s.all_this_year.length,
          next_event_iso: s.next_event_iso,
          schema_version: s.schema_version,
        })),
      ).then((result) => {
        // time_and_log swallows errors and returns null, so derive the
        // tick outcome from its result — otherwise a failed rebuild
        // still logs tick_complete outcome:ok and blinds any monitor.
        log_event("cron.tick_complete", {
          outcome: result === null ? "error" : "ok",
          duration_ms: Date.now() - cron_started_at,
          scheduled_at: new Date(event.scheduledTime).toISOString(),
          cron: event.cron,
        });
      }),
    );
  },
} satisfies ExportedHandler<Env>;

// ---------- structured logging helpers
//
// Workers Logs picks up `console.log(JSON.stringify(...))` calls and
// stores them as queryable records. Wrapping the cron steps in this
// helper means every cron tick has a queryable timeline of which
// pieces ran, how long they took, and whether they failed.

function log_event(event: string, fields: Record<string, unknown>): void {
  console.log(
    JSON.stringify({
      event,
      ts: new Date().toISOString(),
      ...fields,
    }),
  );
}

async function time_and_log<T>(
  event: string,
  fn: () => Promise<T>,
): Promise<T | null> {
  const started_at = Date.now();
  try {
    const value = await fn();
    const detail =
      value && typeof value === "object"
        ? (value as Record<string, unknown>)
        : {};
    log_event(event, {
      outcome: "ok",
      duration_ms: Date.now() - started_at,
      ...detail,
    });
    return value;
  } catch (err) {
    log_event(event, {
      outcome: "error",
      duration_ms: Date.now() - started_at,
      error: err instanceof Error ? err.message : String(err),
      stack: err instanceof Error ? err.stack : undefined,
    });
    return null;
  }
}
