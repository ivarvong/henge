// SolarTimeline — the day, distilled.
//
// A horizontal 24-hour strip with sky-color gradient + tick marks at
// each solar event. Names + times live in a clean text grid below
// the strip (NOT crammed on top of it, where labels collide).
//
// Computed by astronomy-engine in the snapshot
// (packages/physics/src/twilight.ts).

import type { solar_times } from "@hengenyc/physics";

interface event_row {
  readonly key: string;
  readonly iso: string;
  readonly label: string;
}

const FMT_NY_HM = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

function fmt_time(iso: string): string {
  return FMT_NY_HM.format(new Date(iso));
}

function morning_events(t: solar_times): event_row[] {
  const out: event_row[] = [];
  const push = (iso: string | null, label: string) => {
    if (iso) out.push({ key: label, iso, label });
  };
  push(t.astronomical_dawn, "Astronomical dawn");
  push(t.nautical_dawn, "Nautical dawn");
  push(t.civil_dawn, "Civil dawn");
  push(t.sunrise, "Sunrise");
  push(t.morning_golden_end, "Golden hour end");
  push(t.solar_noon, "Solar noon");
  return out;
}

function evening_events(t: solar_times): event_row[] {
  const out: event_row[] = [];
  const push = (iso: string | null, label: string) => {
    if (iso) out.push({ key: label, iso, label });
  };
  push(t.evening_golden_start, "Golden hour start");
  push(t.sunset, "Sunset");
  push(t.evening_blue_start, "Blue hour");
  push(t.civil_dusk, "Civil dusk");
  push(t.nautical_dusk, "Nautical dusk");
  push(t.astronomical_dusk, "Astronomical dusk");
  return out;
}

// NY midnight (UTC ms) of the day implied by an ISO instant.
function ny_midnight_ms_for(iso: string): number {
  const dt = new Date(iso);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    hour: "2-digit",
    hour12: false,
    minute: "2-digit",
  }).formatToParts(dt);
  const h = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
  const m = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  const offset_ms = (h * 60 + m) * 60_000 + dt.getSeconds() * 1000;
  return dt.getTime() - offset_ms;
}

export interface solar_timeline_props {
  readonly times: solar_times;
  readonly day_label: string;
}

export function SolarTimeline({ times, day_label }: solar_timeline_props) {
  const anchor_iso = times.sunrise ?? times.civil_dawn ?? times.sunset;
  if (!anchor_iso) return null;
  const midnight_ms = ny_midnight_ms_for(anchor_iso);

  const morning = morning_events(times);
  const evening = evening_events(times);
  const all_events = [...morning, ...evening];

  const pos = (iso: string) =>
    ((new Date(iso).getTime() - midnight_ms) / 86_400_000) * 800;

  return (
    <div className="mt-4">
      <div className="mb-3 flex items-baseline justify-between">
        <div className="text-[10px] uppercase tracking-[0.18em] text-stone-500">
          Solar day
        </div>
        <div className="text-xs text-stone-500">
          NY-local · {day_label}
        </div>
      </div>

      {/* Strip: sky-color gradient + tick at each event. No labels
          on the strip itself. */}
      <svg
        viewBox="0 0 800 50"
        className="block w-full h-auto"
        role="img"
        aria-label={`Solar day for ${day_label}: sunrise ${times.sunrise ? fmt_time(times.sunrise) : "—"}, sunset ${times.sunset ? fmt_time(times.sunset) : "—"}.`}
      >
        <defs>
          <linearGradient id="solar_day_grad" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="rgb(8 8 14)" />
            <stop offset="14%" stopColor="rgb(40 30 50)" />
            <stop offset="22%" stopColor="rgb(80 60 80)" />
            <stop offset="28%" stopColor="rgb(245 180 110 / 0.7)" />
            <stop offset="50%" stopColor="rgb(255 230 160 / 0.5)" />
            <stop offset="72%" stopColor="rgb(245 180 110 / 0.7)" />
            <stop offset="78%" stopColor="rgb(80 60 80)" />
            <stop offset="86%" stopColor="rgb(40 30 50)" />
            <stop offset="100%" stopColor="rgb(8 8 14)" />
          </linearGradient>
        </defs>
        <rect x={0} y={10} width={800} height={14} fill="url(#solar_day_grad)" rx={2} />

        {/* Hour tick labels — every 3 hours, below the strip */}
        {[0, 3, 6, 9, 12, 15, 18, 21].map((h) => {
          const x = (h / 24) * 800;
          return (
            <g key={`h-${h}`}>
              <line
                x1={x}
                x2={x}
                y1={6}
                y2={28}
                stroke="rgb(68 64 60)"
                strokeWidth={0.5}
              />
              <text
                x={x}
                y={44}
                fontSize="10"
                fill="rgb(120 113 108)"
                textAnchor="middle"
                fontFamily="ui-sans-serif, system-ui, sans-serif"
                style={{ fontVariantNumeric: "tabular-nums" }}
              >
                {h.toString().padStart(2, "0")}
              </text>
            </g>
          );
        })}

        {/* Event ticks. Pure typographic emphasis — major events
            (sunrise, noon, sunset) are full-height white ticks;
            twilights are short grey ticks. No amber here — amber
            belongs to the henge alignment, not to every sunrise. */}
        {all_events.map((e) => {
          const x = pos(e.iso);
          const major =
            e.label === "Sunrise" || e.label === "Sunset" || e.label === "Solar noon";
          return (
            <line
              key={e.key}
              x1={x}
              x2={x}
              y1={major ? 4 : 9}
              y2={major ? 30 : 25}
              stroke={major ? "rgb(245 245 244)" : "rgb(168 162 158 / 0.6)"}
              strokeWidth={major ? 1.5 : 0.8}
            />
          );
        })}
      </svg>

      {/* Marquee events only — Sunrise, Solar noon, Sunset.
          Three-up on wide screens, stacked on mobile. The strip
          above carries every twilight as a tick; the list is just
          the headline times a henge visitor came for. */}
      <dl className="mt-3 grid grid-cols-1 gap-x-8 gap-y-1 sm:grid-cols-3 font-mono text-[11px] tabular-nums">
        {[
          { key: "Sunrise", iso: times.sunrise, label: "Sunrise" },
          { key: "Solar noon", iso: times.solar_noon, label: "Solar noon" },
          { key: "Sunset", iso: times.sunset, label: "Sunset" },
        ]
          .filter((e): e is { key: string; iso: string; label: string } =>
            e.iso !== null,
          )
          .map((e) => (
            <div
              key={e.key}
              className="flex items-baseline justify-between"
            >
              <dt className="uppercase tracking-wider text-[10px] text-stone-200 font-semibold">
                {e.label}
              </dt>
              <dd className="text-stone-100 font-semibold">
                {fmt_time(e.iso)}
              </dd>
            </div>
          ))}
      </dl>
    </div>
  );
}
