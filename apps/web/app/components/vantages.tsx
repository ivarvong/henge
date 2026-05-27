// Vantages — five AMNH-recommended viewing locations for
// Manhattanhenge. Stand at the intersection, look west: each spot
// is a cross-street with a long unobstructed sightline to the
// Palisades, and is east of (or at the longitude of) the densely
// built canyon so the buildings frame the sun rather than block it.
//
// Coordinates are exact, supplied by the project owner; matched
// against the AMNH list at amnh.org.
//
// Each vantage also shows the tallest building intersecting its
// sightline ray, computed from NYC Open Data Building Footprints
// (qb5r-6dgf) — see scripts/build_horizon_profiles.py. This is real
// per-vantage data, not the AMNH-canonical 42nd Street horizon
// applied uniformly.

import { get_horizon_profile, type horizon_building } from "@hengenyc/physics";

export interface vantage_henge_for_display {
  readonly id: string;
  readonly bearing_deg: number;
  readonly canyon_length_m: number;
  readonly canyon_width_m: number;
  readonly visibility_window_min: number;
  readonly events: ReadonlyArray<{
    readonly ny_date: string;
    readonly time_local: string;
    readonly amnh_label: "half" | "full";
    readonly datetime_utc: string;
  }>;
}

interface vantage {
  readonly id: string;
  readonly street: string;
  readonly place: string;
  readonly note: string;
  readonly lat: number;
  readonly lon: number;
  readonly canonical?: boolean;
}

const VANTAGES: ReadonlyArray<vantage> = [
  {
    id: "w42-5av",
    street: "42nd Street",
    place: "5th Avenue",
    note:
      "The American Museum of Natural History's canonical observer point. At the New York Public Library; the published times use this vantage as their reference.",
    lat: 40.75343,
    lon: -73.98075,
    canonical: true,
  },
  {
    id: "w57-park",
    street: "57th Street",
    place: "Park Avenue",
    note:
      "Wide cross-street, deep canyon. The Park Avenue median splits the eastern approach.",
    lat: 40.76153,
    lon: -73.97055,
  },
  {
    id: "w34-park",
    street: "34th Street",
    place: "Park Avenue",
    note:
      "A wide Midtown cross-street. The Empire State Building stands at its Fifth Avenue corner; the sightline runs west toward the Hudson.",
    lat: 40.7471886,
    lon: -73.9815652,
  },
  {
    id: "w23-1av",
    street: "23rd Street",
    place: "1st Avenue",
    note:
      "Long uninterrupted sightline west to the Hudson. Less photographed than 42nd.",
    lat: 40.73683,
    lon: -73.97839,
  },
  {
    id: "w14-1av",
    street: "14th Street",
    place: "1st Avenue",
    note:
      "The southernmost of the canonical cross-streets. The sightline runs west along the southern edge of Union Square toward the Hudson.",
    lat: 40.73129,
    lon: -73.98242,
  },
];

function maps_url(v: vantage): string {
  return `https://www.google.com/maps/search/?api=1&query=${v.lat},${v.lon}`;
}

function format_distance(m: number): string {
  if (m >= 1000) return `${(m / 1000).toFixed(2)} km`;
  return `${Math.round(m)} m`;
}

// "2026-05-28" → "May 28"
const FMT_SHORT = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  month: "short",
  day: "numeric",
});
function format_ny_short_date(ny_date: string): string {
  const [y, m, d] = ny_date.split("-").map(Number);
  // NY-local noon anchor avoids tz-fence-post issues
  return FMT_SHORT.format(new Date(Date.UTC(y, m - 1, d, 16)));
}

function format_height(m: number): string {
  return `${Math.round(m)} m`;
}

// One sightline data line per vantage: the tallest building the
// 1-D centerline ray intersects, with its distance and apparent
// altitude from this vantage. Methodology has limits (a 1-D ray on
// a 30-m wide street will pass through buildings flanking the
// street at long distance), so we present it as "buildings IN the
// sightline corridor," not as an overriding horizon altitude.
function SightlineLine({
  tallest,
  hit_count,
}: {
  readonly tallest: horizon_building;
  readonly hit_count: number;
}) {
  return (
    <p className="mt-1 font-mono text-[11px] leading-relaxed text-stone-600 tabular-nums">
      Sightline · tallest of {hit_count}:{" "}
      <span className="text-stone-400">{format_height(tallest.height_m)}</span>{" "}
      @ <span className="text-stone-400">{format_distance(tallest.distance_m)}</span>{" "}
      ·{" "}
      <span className="text-stone-400">
        {tallest.apparent_alt_deg.toFixed(2)}°
      </span>{" "}
      apparent
    </p>
  );
}

// Typographic list, no card chrome. Tufte's data-ink ratio: every
// pixel either names a vantage or describes it. The "Open in Maps"
// chip earns its place as the actionable affordance.
export interface vantages_props {
  readonly henges_by_id?: ReadonlyMap<string, vantage_henge_for_display>;
  /** Today's NY-local date so we can show the upcoming event for
      each vantage. */
  readonly now_iso?: string;
}

export function Vantages({ henges_by_id, now_iso }: vantages_props = {}) {
  const now = now_iso ? new Date(now_iso) : new Date();
  return (
    <>
      <p className="mt-2 max-w-prose text-xs leading-relaxed text-stone-500">
        Bearings, canyon lengths, and ROW widths come from an{" "}
        <a
          href="/survey"
          className="text-stone-300 underline-offset-2 hover:text-amber-300 hover:underline"
        >
          eyes-on-imagery survey
        </a>
        : four pins per canyon (NW, SW, NE, SE) at the building
        corners that frame each canyon. All five canyon centerlines
        lie within 0.04° of the American Museum of Natural
        History&rsquo;s published 299.1° (σ = 0.019°). The visibility
        window is how long the sun&rsquo;s disc fits inside the
        canyon opening as it sweeps west.
      </p>
      <ol className="mt-4 divide-y divide-stone-900/70 border-y border-stone-900/70">
      {VANTAGES.map((v) => {
        const profile = get_horizon_profile(v.id);
        return (
          <li key={v.id} className="py-4">
            <a
              href={maps_url(v)}
              target="_blank"
              rel="noopener noreferrer"
              className="group grid grid-cols-[1fr_auto] items-baseline gap-x-6"
            >
              <div className="min-w-0">
                <h3 className="text-sm font-medium">
                  <span
                    className={
                      v.canonical ? "text-amber-300" : "text-stone-200"
                    }
                  >
                    {v.street}
                  </span>
                  <span className="text-stone-500"> · {v.place}</span>
                </h3>
                <p className="mt-1 max-w-prose text-xs leading-relaxed text-stone-500">
                  {v.note}
                </p>
                {/* Per-vantage henge data — bearing, canyon, upcoming events. */}
                {henges_by_id?.get(v.id) && (() => {
                  const h = henges_by_id.get(v.id)!;
                  const next = h.events.find(
                    (e) => new Date(e.datetime_utc) > now,
                  );
                  return (
                    <>
                      <p className="mt-1.5 font-mono text-[11px] leading-relaxed text-stone-500 tabular-nums">
                        Bearing{" "}
                        <span className="text-stone-300">
                          {h.bearing_deg.toFixed(3)}°
                        </span>{" "}
                        · canyon{" "}
                        <span className="text-stone-300">
                          {(h.canyon_length_m / 1000).toFixed(2)} km
                        </span>{" "}
                        ×{" "}
                        <span className="text-stone-300">
                          {h.canyon_width_m.toFixed(0)} m
                        </span>{" "}
                        · window{" "}
                        <span className="text-stone-300">
                          {h.visibility_window_min.toFixed(1)} min
                        </span>
                      </p>
                      {next && (
                        <p className="mt-1 font-mono text-[11px] leading-relaxed text-stone-500 tabular-nums">
                          Next:{" "}
                          <span className="text-amber-300">
                            {next.amnh_label === "half" ? "Half" : "Full"} Sun
                          </span>
                          {" "}·{" "}
                          <span className="text-stone-300">
                            {format_ny_short_date(next.ny_date)}
                          </span>
                          {" "}·{" "}
                          <span className="text-stone-300">{next.time_local}</span>
                        </p>
                      )}
                    </>
                  );
                })()}
                {profile && profile.tallest_hit && (
                  <SightlineLine
                    tallest={profile.tallest_hit}
                    hit_count={profile.hit_count}
                  />
                )}
              </div>
              <span className="whitespace-nowrap text-[10px] uppercase tracking-wider text-stone-600 group-hover:text-stone-400">
                Open in Maps →
              </span>
            </a>
          </li>
        );
      })}
    </ol>
    </>
  );
}
