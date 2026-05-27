// Home — Manhattanhenge.
//
// Edge-SSR'd, but the loader never runs the physics engine. A Cron
// Trigger pre-computes the page snapshot hourly into KV; the loader
// reads that snapshot (one KV get, ~5ms global). Everything else is
// arithmetic on those values. TTFB is dominated by the KV round-trip
// and React SSR — no VSOP87 iteration on the hot path.
//
// See app/lib/snapshot.ts for the snapshot schema and builder.

import type { Route } from "./+types/home";
import {
  build_snapshot,
  get_snapshot,
  put_snapshot,
  type snapshot,
  type snapshot_event,
} from "../lib/snapshot";
import {
  Article,
  Badge,
  Dek,
  Eyebrow,
  FigCaption,
  Figure,
  Hed,
  Highlight,
  MetadataLine,
  Section,
  Source,
} from "@hengenyc/ui";
import { SolarTimeline } from "../components/solar-timeline";
import { SunsetMap } from "../components/sunset-map";
import { Vantages } from "../components/vantages";

// Tiny inline strip showing where an event sits in the year. Anchors
// the alignments list back to the sweep chart visually — the dot
// position here is the same x position as in the chart's grid line.
function YearStrip({ doy, accent }: { doy: number; accent?: boolean }) {
  const STRIP_W = 110;
  const STRIP_H = 6;
  const cx = (doy / 365) * STRIP_W;
  return (
    <svg
      width={STRIP_W}
      height={STRIP_H}
      viewBox={`0 0 ${STRIP_W} ${STRIP_H}`}
      className="mt-2 block"
      role="presentation"
      aria-hidden
    >
      <line
        x1={0}
        y1={STRIP_H / 2}
        x2={STRIP_W}
        y2={STRIP_H / 2}
        stroke="rgb(255 255 255 / 0.08)"
      />
      <circle
        cx={cx}
        cy={STRIP_H / 2}
        r={2.5}
        fill={accent ? "rgb(252 211 77)" : "rgb(214 211 209 / 0.7)"}
      />
    </svg>
  );
}

// ---------- loader

interface next_event_view extends snapshot_event {
  readonly days_away: number;
  readonly is_today: boolean;
}

/**
 * What the chart would display for the selected day. Computed in the
 * loader so SSR HTML reflects the ?day=N URL param AND so the
 * embedded page-state JSON exactly matches what the user sees.
 *
 * This is the closed-loop contract: anything that goes into the chart
 * comes out here, queryable. A test can `curl /?day=147` and parse
 * the JSON to assert that, e.g., published_event.label === "Half Sun
 * on the Grid" without rendering React.
 */
interface chart_view_model {
  readonly selected_doy: number;
  readonly selected_ny_date: string; // "2026-05-28"
  readonly selected_long_label: string; // "Thursday, May 28"
  readonly sun_az_deg: number;
  readonly grid_az_deg: number;
  readonly gap_from_grid_deg: number; // grid - sun_az
  readonly at_henge: boolean;
  readonly published_event: {
    readonly label: "Half Sun on the Grid" | "Full Sun on the Grid";
    readonly amnh_label: "half" | "full";
    readonly time_local: string;
    readonly datetime_utc: string;
  } | null;
  readonly is_today: boolean;
}

/**
 * Structured view of everything the page is rendering. Always emitted
 * as a <script id="page-state"> JSON block so tests can curl any URL
 * and assert the derived state without parsing HTML.
 */
interface page_view_model {
  readonly url: {
    readonly date_param: string | null;
    readonly date_param_resolved: boolean;
  };
  readonly now_utc: string;
  readonly snapshot_generated_at: string;
  readonly snapshot_age_seconds: number;
  readonly schema_version: number;
  readonly chart: chart_view_model;
  readonly hero: {
    readonly next_event_iso: string | null;
    readonly next_event_label:
      | "Half Sun on the Grid"
      | "Full Sun on the Grid"
      | null;
    readonly next_event_date_long: string | null;
    readonly next_event_time_local: string | null;
    readonly days_away: number | null;
    readonly is_today: boolean;
  };
  readonly events_this_year_count: number;
}

interface loader_data {
  readonly snapshot: snapshot;
  readonly snapshot_age_seconds: number;
  readonly next_event: next_event_view | null;
  readonly next_event_amnh_time: string | null;
  readonly now_iso: string;
  readonly chart_state: chart_view_model;
  readonly page_state: page_view_model;
}

/**
 * Load the page snapshot from KV; fall back to inline build if it's
 * missing (cold-deploy state) or if the schema is wrong. Either way
 * the hot path runs zero ephemeris iterations on warm requests.
 */
async function load_snapshot(
  kv: KVNamespace,
  ctx: ExecutionContext,
): Promise<snapshot> {
  const existing = await get_snapshot(kv);
  if (existing) return existing;
  // Cold path: KV is empty (just-deployed). Build inline so this
  // request still serves, and write to KV via waitUntil so subsequent
  // requests are warm even before the next cron tick.
  const fresh = build_snapshot();
  ctx.waitUntil(put_snapshot(kv, fresh));
  return fresh;
}

// Parse ?date=YYYY-MM-DD as a NYC-local calendar date and return its
// NYC-doy within the snapshot's year. Returns null if absent or
// malformed. NYC-local is the project's home tz (henge.nyc — the
// city's grid bearing IS the whole point); other henges in other
// cities are downstream work that may add a city parameter, but the
// shape "scrub to a calendar date" is right for any city.
function parse_date_param(
  url_str: string,
  year: number,
): { doy: number | null; raw: string | null } {
  try {
    const u = new URL(url_str);
    const v = u.searchParams.get("date");
    if (!v) return { doy: null, raw: null };
    // Strict YYYY-MM-DD; reject everything else so the contract is
    // unambiguous (no "today", no "may 28", no MM/DD/YYYY).
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
    if (!m) return { doy: null, raw: v };
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    if (y !== year) return { doy: null, raw: v };
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return { doy: null, raw: v };
    const jan1 = Date.UTC(y, 0, 1);
    const target = Date.UTC(y, mo - 1, d);
    const doy = Math.round((target - jan1) / 86_400_000);
    if (doy < 0 || doy > 365) return { doy: null, raw: v };
    return { doy, raw: v };
  } catch {
    return { doy: null, raw: null };
  }
}

export async function loader({
  context,
  request,
}: Route.LoaderArgs): Promise<loader_data> {
  const now = new Date();
  const kv = context.cloudflare.env.WEATHER;

  const snap = await load_snapshot(kv, context.cloudflare.ctx);
  const snapshot_age_seconds = Math.max(
    0,
    Math.round((now.getTime() - new Date(snap.generated_at).getTime()) / 1000),
  );

  // ---- next event (derive countdown at render time so "in N days" is
  // accurate to the second, not the hour the snapshot was built).
  const next_event: next_event_view | null = (() => {
    if (snap.next_event_index < 0 || !snap.next_event_iso) return null;
    const ev = snap.all_this_year[snap.next_event_index];
    const ev_t = new Date(ev.datetime_utc).getTime();
    const ny_today = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/New_York",
    }).format(now);
    const ny_event = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/New_York",
    }).format(new Date(ev_t));
    return {
      ...ev,
      days_away: Math.max(
        0,
        Math.round((ev_t - now.getTime()) / 86_400_000),
      ),
      is_today: ny_today === ny_event,
    };
  })();

  // ---- chart view-model
  //
  // The chart's displayed state for whatever day is selected. SSR
  // uses this; the embedded JSON block uses this. Tests can curl
  // /?day=N and parse the JSON to assert chart claims without
  // rendering React.
  const FMT_NY_LONG_LABEL = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "long",
    month: "long",
    day: "numeric",
  });
  const FMT_NY_YMD = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const date_param = parse_date_param(request.url, snap.year);
  const selected_doy = date_param.doy ?? snap.today_doy;
  const selected_ny_anchor = new Date(
    Date.UTC(snap.year, 0, 1, 16, 0, 0) + selected_doy * 86_400_000,
  );
  const sun_az_selected =
    snap.sunset_az_by_doy[Math.max(0, Math.min(365, selected_doy))] ??
    snap.grid_az_deg;
  // Filter events to ONLY the snapshot's current year. all_this_year
  // also contains next year's events (for end-of-December "next event"
  // resolution), and a NY-doy of 149 could match either 2026-05-30
  // (not a henge) or 2027-05-30 (Full Sun). Without the year filter
  // the chart lights up 2027's event on the 2026 timeline.
  const current_year_events = snap.all_this_year.filter(
    (e) => new Date(e.datetime_utc).getUTCFullYear() <= snap.year + 1
      ? new Intl.DateTimeFormat("en-CA", {
          timeZone: "America/New_York",
          year: "numeric",
        }).format(new Date(e.datetime_utc)) === String(snap.year)
      : false,
  );
  const chart_event = current_year_events.find(
    (e) => e.doy === selected_doy,
  );
  const chart_state: chart_view_model = {
    selected_doy,
    selected_ny_date: FMT_NY_YMD.format(selected_ny_anchor),
    selected_long_label: FMT_NY_LONG_LABEL.format(selected_ny_anchor),
    sun_az_deg: sun_az_selected,
    grid_az_deg: snap.grid_az_deg,
    gap_from_grid_deg: snap.grid_az_deg - sun_az_selected,
    at_henge: chart_event !== undefined,
    published_event: chart_event
      ? {
          label: chart_event.label,
          amnh_label: chart_event.amnh_label,
          time_local: chart_event.time_local,
          datetime_utc: chart_event.datetime_utc,
        }
      : null,
    is_today: selected_doy === snap.today_doy,
  };

  const page_state: page_view_model = {
    url: {
      date_param: date_param.raw,
      date_param_resolved: date_param.doy !== null,
    },
    now_utc: now.toISOString(),
    snapshot_generated_at: snap.generated_at,
    snapshot_age_seconds,
    schema_version: snap.schema_version,
    chart: chart_state,
    hero: {
      next_event_iso: snap.next_event_iso,
      next_event_label: next_event?.label ?? null,
      next_event_date_long: next_event?.date_long ?? null,
      next_event_time_local: next_event?.time_local ?? null,
      days_away: next_event?.days_away ?? null,
      is_today: next_event?.is_today ?? false,
    },
    events_this_year_count: snap.all_this_year.filter(
      (e) => new Date(e.datetime_utc).getUTCFullYear() === snap.year,
    ).length,
  };

  // AMNH publishes to the whole minute, rounding up; we display the
  // round-to-nearest minute. Compute AMNH's value here — server-side,
  // once — so the client never re-formats it: Intl's space glyph
  // before AM/PM differs across ICU builds (Worker vs browser), and a
  // client re-format would mismatch the SSR text and break hydration.
  const next_event_amnh_time = (() => {
    if (next_event === null) return null;
    const ms = new Date(next_event.datetime_utc).getTime();
    const fmt = (t: number) =>
      new Intl.DateTimeFormat("en-US", {
        timeZone: "America/New_York",
        hour: "numeric",
        minute: "2-digit",
        hour12: true,
      }).format(new Date(t));
    const rounded = Math.round(ms / 60_000) * 60_000;
    const ceiled = Math.ceil(ms / 60_000) * 60_000;
    return fmt(ceiled) === fmt(rounded) ? null : fmt(ceiled);
  })();

  return {
    snapshot: snap,
    snapshot_age_seconds,
    next_event,
    next_event_amnh_time,
    now_iso: now.toISOString(),
    chart_state,
    page_state,
  };
}

// ---------- meta

export function meta({ data }: Route.MetaArgs) {
  const next = data?.next_event;
  const when =
    next == null
      ? ""
      : next.days_away === 0
        ? "tonight"
        : next.days_away === 1
          ? "tomorrow"
          : `in ${next.days_away} days`;
  const title = next
    ? `Manhattanhenge ${when} — henge.nyc`
    : "henge.nyc — Manhattanhenge";
  const description = next
    ? `Next alignment: ${next.label}, ${next.date_long} at ${next.time_local}.`
    : "When Manhattan's street grid meets the setting sun.";
  // Key the share-image URL to the next event so X/social re-crawl a
  // fresh resource each event (and so a stale/broken cached crawl is
  // bypassed). The /og.png route ignores the query — it always renders
  // from the current snapshot.
  const og_image = next
    ? `https://henge.nyc/og.png?e=${next.datetime_utc.slice(0, 10)}`
    : "https://henge.nyc/og.png";
  return [
    { title },
    { name: "description", content: description },
    { property: "og:title", content: title },
    { property: "og:description", content: description },
    { property: "og:url", content: "https://henge.nyc/" },
    { property: "og:type", content: "website" },
    { property: "og:image", content: og_image },
    { property: "og:image:width", content: "1200" },
    { property: "og:image:height", content: "630" },
    { name: "twitter:card", content: "summary_large_image" },
    { name: "twitter:title", content: title },
    { name: "twitter:description", content: description },
    { name: "twitter:image", content: og_image },
  ];
}

// ---------- component

export default function Home({ loaderData }: Route.ComponentProps) {
  const { snapshot: snap, next_event, next_event_amnh_time } = loaderData;
  const today_doy = snap.today_doy;
  const grid_az_deg = snap.grid_az_deg;
  // Events list rendered in the "all this year" section — only the
  // ones inside the current calendar year (next-year spillover lives
  // in the snapshot but doesn't belong in the visible list).
  const all_this_year = snap.all_this_year.filter(
    (e) => new Date(e.datetime_utc).getUTCFullYear() === snap.year,
  );
  const year = snap.year;

  const countdown =
    next_event === null
      ? null
      : next_event.is_today
        ? "tonight"
        : next_event.days_away === 1
          ? "tomorrow"
          : `in ${next_event.days_away} days`;

  return (
    <Article>
      <Eyebrow>manhattanhenge</Eyebrow>
      <Hed level={1} className="mt-3">
        When Manhattan&rsquo;s grid meets the setting sun
      </Hed>

      <Dek className="mt-5">
        Manhattan&rsquo;s streets miss true east–west by about 29°. But
        the sunset point drifts north and south along the horizon all
        year, and twice it lands right where the cross-streets point —
        the whole island, briefly, a sundial.
        {next_event && (
          <>
            {" "}The next alignment is{" "}
            <Highlight>{next_event.label}</Highlight>,{" "}
            <Highlight>{next_event.date_long}</Highlight> at{" "}
            <Highlight tone="accent">{next_event.time_local}</Highlight>
            {next_event_amnh_time && (
              <span className="text-stone-500"> (AMNH: {next_event_amnh_time})</span>
            )}
            {countdown && (
              <span className="text-stone-500"> · {countdown}</span>
            )}
            .
          </>
        )}
      </Dek>

      <p className="mt-6 max-w-prose text-[15px] leading-relaxed text-stone-400">
        Find a wide cross-street and look west &mdash; the farther east
        you stand, the better.
      </p>

      <p className="mt-3 max-w-prose text-[13px] leading-relaxed text-stone-500">
        Times are computed to the second from the sun&rsquo;s motion,
        with the grid bearing measured from satellite imagery, and
        reconciled with the American Museum of Natural History&rsquo;s
        published minutes &mdash; the full method is below.
      </p>

      <p className="mt-6 text-[10px] uppercase tracking-[0.2em] text-stone-500">
        By{" "}
        <a
          href="https://ivarvong.com?ref=henge.nyc"
          target="_blank"
          rel="noopener noreferrer"
          className="text-stone-300 underline-offset-2 hover:text-amber-300 hover:underline"
        >
          Ivar Vong
        </a>
      </p>

      <Figure breakout>
        <SunsetMap
          year={year}
          today_doy={today_doy}
          initial_selected_doy={loaderData.chart_state.selected_doy}
          grid_az_deg={grid_az_deg}
          sunset_az_by_doy={snap.sunset_az_by_doy}
          events={snap.all_this_year
            .filter(
              (e) =>
                new Intl.DateTimeFormat("en-CA", {
                  timeZone: "America/New_York",
                  year: "numeric",
                }).format(new Date(e.datetime_utc)) === String(snap.year),
            )
            .map((e) => ({
              doy: e.doy,
              amnh_label: e.amnh_label,
              datetime_utc: e.datetime_utc,
              label: e.label,
              time_local: e.time_local,
            }))}
        />
        <FigCaption>
          Manhattan from above; the ray points to where the sun sets,
          seen from 5th &amp; 42nd. The grid runs{" "}
          {(grid_az_deg - 270).toFixed(1)}° north of true west. The ray
          locks amber the two times a year it lines up with the
          cross-streets.
        </FigCaption>
        <Source className="!normal-case !tracking-normal text-[11px] text-stone-500 leading-relaxed">
          Sun positions from VSOP87 (Meeus). Grid azimuth 299.1° per
          AMNH Hayden Planetarium, confirmed by a five-canyon{" "}
          <a
            href="/survey"
            className="text-stone-400 underline-offset-2 hover:text-amber-300 hover:underline"
          >
            eyes-on-imagery survey
          </a>{" "}
          (σ 0.019°). Observer: 5th Avenue at 42nd Street.
        </Source>
      </Figure>

      <Section gap="tight">
        <SolarTimeline
          times={snap.solar_times_today}
          day_label={
            new Intl.DateTimeFormat("en-US", {
              timeZone: "America/New_York",
              weekday: "long",
              month: "long",
              day: "numeric",
            }).format(new Date(snap.generated_at))
          }
        />
      </Section>

      <Section>
        <Eyebrow as="div">How the times are calculated</Eyebrow>
        <Hed level={2} className="mt-3">
          Three numbers, two events, four dates
        </Hed>
        <p className="mt-5 max-w-prose text-base leading-relaxed text-stone-300">
          Manhattanhenge happens when three things line up: the
          angle of Manhattan&rsquo;s east–west streets, the height
          of the visible western horizon, and the size of the sun
          itself. Each is nearly fixed; the trick is when they
          meet.
        </p>

        <div className="mt-10 grid grid-cols-1 gap-8 sm:grid-cols-3 sm:gap-6">
          <PhysicsConstant value={`${grid_az_deg.toFixed(1)}°`} label="The grid bearing">
            Manhattan&rsquo;s cross-streets run on this compass bearing. The
            Commissioners&rsquo; Plan of 1811 tilted the grid roughly
            29° off true east&ndash;west; AMNH calibrated the exact
            value from the 42nd Street sightline.
          </PhysicsConstant>
          <PhysicsConstant value="0.5°" label="The horizon altitude">
            The apparent altitude AMNH publishes the half-sun
            against. Looking west across the Hudson, the visible
            horizon sits about half a degree above a flat-ocean one;
            each event is timed to the moment the sun reaches it.
          </PhysicsConstant>
          <PhysicsConstant value="0.27°" label="The sun's radius">
            The sun&rsquo;s angular radius as it appears from Earth,
            just over a quarter of a degree. It&rsquo;s also the
            altitude gap between the two named events: the disc climbs
            exactly one radius from half sun to full.
          </PhysicsConstant>
        </div>

        <p className="mt-10 max-w-prose text-base leading-relaxed text-stone-300">
          Each cycle has two named events.{" "}
          <span className="text-stone-100">Half Sun on the Grid</span> is
          the moment the sun&rsquo;s center sits on the visible
          horizon &mdash; half the disc showing, the other half below.{" "}
          <span className="text-stone-100">Full Sun on the Grid</span>{" "}
          is the moment, the next day or the day before, when the
          whole disc has cleared the horizon, its bottom edge resting
          on it. Within a cycle the two fall on consecutive days; the
          order flips across the solstice &mdash; half then full in
          spring, full then half in July.
        </p>

        <p className="mt-8 max-w-prose text-base leading-relaxed text-stone-300">
          <span className="text-stone-100">Why these two days, and
          not the next.</span> The sun reaches Manhattan&rsquo;s
          compass bearing &mdash;{" "}
          <span className="tabular-nums">{grid_az_deg.toFixed(1)}°</span>,
          the angle the cross-streets run &mdash; every day in late
          May and again in early July. What changes from day to day
          is how high in the sky the sun is when it crosses that
          bearing. As the year approaches the summer solstice, it
          sits about{" "}
          <span className="text-stone-100 tabular-nums">a fifth of a degree</span>{" "}
          higher each day. The two named days each cycle are the
          ones where that height lands in the narrow band between
          the visible horizon and the cornices that frame the
          cross-street.
        </p>

        <p className="mt-4 max-w-prose text-base leading-relaxed text-stone-300">
          The procedure: walk each day of the year forward in time.
          At some point in the afternoon the sun&rsquo;s compass
          bearing reaches{" "}
          <span className="tabular-nums">{grid_az_deg.toFixed(1)}°</span>{" "}
          on its way down toward the horizon. Look at how high the
          sun is in the sky at that moment. Keep the days when that
          height is closest to AMNH&rsquo;s two published altitudes.
          Four dates a year.
        </p>

        <p className="mt-4 max-w-prose text-base leading-relaxed text-stone-300">
          Sun positions come from{" "}
          <a
            href="https://en.wikipedia.org/wiki/VSOP_(planets)"
            target="_blank"
            rel="noopener noreferrer"
            className="text-stone-100 underline-offset-2 hover:text-amber-300 hover:underline"
          >
            VSOP87
          </a>
          , a mathematical theory of the solar system&rsquo;s
          motion published in 1988 by the French astronomers
          Bretagnon and Francou. The numbers are cross-checked
          against{" "}
          <a
            href="https://ssd.jpl.nasa.gov/planets/eph_export.html"
            target="_blank"
            rel="noopener noreferrer"
            className="text-stone-100 underline-offset-2 hover:text-amber-300 hover:underline"
          >
            DE440
          </a>
          , the most precise modern ephemeris &mdash; a table of
          positions over time &mdash; maintained by NASA&rsquo;s Jet
          Propulsion Laboratory. The two methods agree on the
          sun&rsquo;s 2026 bearings to within{" "}
          <span className="tabular-nums">1.7 arcseconds</span>, or
          about a thousandth of the moon&rsquo;s apparent width.
          Refraction uses Saemundsson&rsquo;s 1986 formula at
          standard atmosphere.
        </p>

        <p className="mt-4 max-w-prose text-base leading-relaxed text-stone-300">
          <span className="text-stone-100">AMNH residual.</span>{" "}
          The American Museum of Natural History publishes
          minute-precision times. Across the four 2026 dates, the
          engine&rsquo;s second-precision values round up to AMNH&rsquo;s
          published minutes:{" "}
          <span className="text-stone-200 tabular-nums">8:13:16 → 8:14</span>,{" "}
          <span className="text-stone-200 tabular-nums">8:12:44 → 8:13</span>,{" "}
          <span className="text-stone-200 tabular-nums">8:19:46 → 8:20</span>,{" "}
          <span className="text-stone-200 tabular-nums">8:20:30 → 8:21</span>.
          The match is consistent with a small convention difference
          &mdash; how the exact moment is defined, or how the time is
          rounded. Without AMNH&rsquo;s internal calculation there is no
          way to say which, so the honest reading is agreement within
          one published minute.
        </p>

      </Section>

      <Section>
        <Eyebrow as="div">The five canyons</Eyebrow>
        <Vantages
          henges_by_id={
            new Map(
              snap.vantage_henges.map((v) => [
                v.id,
                {
                  id: v.id,
                  bearing_deg: v.bearing_deg,
                  canyon_length_m: v.canyon_length_m,
                  canyon_width_m: v.canyon_width_m,
                  visibility_window_min: v.visibility_window_min,
                  events: v.events.map((e) => ({
                    ny_date: e.ny_date,
                    time_local: e.time_local,
                    amnh_label: e.amnh_label,
                    datetime_utc: e.datetime_utc,
                  })),
                },
              ]),
            )
          }
          now_iso={loaderData.now_iso}
        />
      </Section>

      <Section>
        <Eyebrow as="div">
          {year} <span className="text-stone-700">· alignments</span>
        </Eyebrow>
        <ul className="mt-4 divide-y divide-stone-900/70 border-y border-stone-900/70">
          {all_this_year.map((e) => {
            const is_next = next_event?.datetime_utc === e.datetime_utc;
            const is_past = new Date(e.datetime_utc) < new Date();
            return (
              <li
                key={e.datetime_utc}
                className={`grid grid-cols-[1fr_auto] items-baseline gap-x-6 py-4 ${
                  is_past ? "opacity-40" : ""
                }`}
              >
                <div className="min-w-0">
                  <p
                    className={`text-sm font-medium ${
                      is_next ? "text-amber-300" : "text-stone-200"
                    }`}
                  >
                    {e.label}
                    {is_next && countdown && (
                      <Badge className="ml-2">{countdown}</Badge>
                    )}
                  </p>
                  <YearStrip doy={e.doy} accent={is_next} />
                </div>
                <div className="text-right font-mono text-sm tabular-nums text-stone-300">
                  {e.date_short}
                  <div className="mt-0.5 text-xs text-stone-500">
                    {e.time_local}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      </Section>

      <MetadataLine className="mt-12">
        Sun and moon positions from VSOP87 and ELP2000-82B (Meeus).
        Refraction via Saemundsson (1986) at standard atmosphere
        (10°C, 1010 mbar).
        Cross-validated against the American Museum of Natural
        History&rsquo;s published times (within one minute) and
        against JPL&rsquo;s DE440 ephemeris via Skyfield
        (sub-arcsecond, geometric). Observer: 5th Avenue at 42nd
        Street (40.7534°N, 73.9807°W), AMNH-canonical.
      </MetadataLine>

      {/* Page-state JSON — always emitted, small. The closed-loop
          contract: any test can `curl /?day=N` and parse this block
          to assert what the page is actually displaying, without
          rendering React or scraping HTML. See
          scripts/check_page_state.ts for the test harness. */}
      <script
        id="page-state"
        type="application/json"
        // eslint-disable-next-line react/no-danger
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(loaderData.page_state),
        }}
      />
    </Article>
  );
}

// A single constant in the physics explainer: a big amber numeric value,
// a small-caps label, and a paragraph of definition. Three in a row form
// the "what makes the moment" data display.
function PhysicsConstant({
  value,
  label,
  children,
}: {
  readonly value: string;
  readonly label: string;
  readonly children: React.ReactNode;
}) {
  return (
    <div>
      <div className="font-serif text-4xl font-bold leading-none text-amber-300 tabular-nums">
        {value}
      </div>
      <div className="mt-3 text-[10px] uppercase tracking-[0.18em] text-stone-500">
        {label}
      </div>
      <p className="mt-3 text-sm leading-relaxed text-stone-400">{children}</p>
    </div>
  );
}
