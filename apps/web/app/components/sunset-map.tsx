// SunsetMap — Manhattan from above, real polygon, with the sun's
// sunset ray.
//
// The island polygon is the actual NYC Open Data shape (gthc-hcne),
// simplified to ~420 points, ~22 KB. North is up. Vantage at 5th &
// 42nd is placed at its real lat/lon and projected to pixel space.
// The sun ray extends from the vantage in the actual sunset bearing
// for the selected day, ending in the Hudson / NJ direction.
//
// Year scrubber below. 366 pre-computed sunset azimuths ship in the
// snapshot; scrubbing is an O(1) array lookup, no astronomy-engine
// in the client bundle.

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import manhattan_geometry from "../data/manhattan_geometry.json";

const MAP_W = 800;
const MAP_H = 540;
const SCRUB_H = 70;
const TOTAL_H = MAP_H + SCRUB_H + 28;

// ---------- geographic projection
//
// Equirectangular fit centered on the vantage, with cos-lat scaling
// so the polygon's aspect ratio at NYC latitude looks right. We pick
// the window manually (centered roughly on midtown, wide enough to
// show the Hudson on the left for the ray to fall into) instead of
// fitting to the full Manhattan bbox, which would make the island a
// tall sliver in the middle of the SVG.

// AMNH vantage at 5th & 42nd. Real lat/lon, projected.
const VANTAGE_LAT = 40.75343;
const VANTAGE_LON = -73.98075;

// Map window — Manhattan-centric with NJ to the west. Tuned so the
// vantage sits right-of-center and the westbound sun rays land in
// the Hudson / NJ region inside the frame.
const MAP_CENTER_LAT = 40.7720; // pulls midtown into the lower-right
const MAP_CENTER_LON = -73.9920;
// Half-extents in degrees. Width tuned so cos-lat correction keeps
// the island recognizable.
const HALF_LAT = 0.062; // ~6.9 km north/south
// Width derived from SVG aspect ratio:
//   px_per_deg_lat = MAP_H / (2 * HALF_LAT)
//   px_per_deg_lon = px_per_deg_lat * cos(center_lat)
//   half_lon * px_per_deg_lon = MAP_W / 2 → half_lon = (MAP_W / 2) / px_per_deg_lon
const COS_LAT = Math.cos((MAP_CENTER_LAT * Math.PI) / 180);
const PX_PER_DEG_LAT = MAP_H / (2 * HALF_LAT);
const PX_PER_DEG_LON = PX_PER_DEG_LAT * COS_LAT;
const HALF_LON = MAP_W / 2 / PX_PER_DEG_LON;

function project(lon: number, lat: number): [number, number] {
  const x = ((lon - MAP_CENTER_LON) / HALF_LON) * (MAP_W / 2) + MAP_W / 2;
  const y =
    MAP_H / 2 - ((lat - MAP_CENTER_LAT) / HALF_LAT) * (MAP_H / 2);
  return [x, y];
}

const VANTAGE_XY = project(VANTAGE_LON, VANTAGE_LAT);
const VANTAGE = { x: VANTAGE_XY[0], y: VANTAGE_XY[1] };

// Manhattan polygon path string — built once at module load.
const MANHATTAN_PATH = (() => {
  const coords = manhattan_geometry.polygons.manhattan as unknown as ReadonlyArray<
    readonly [number, number]
  >;
  const parts = coords.map(([lon, lat], i) => {
    const [x, y] = project(lon, lat);
    return `${i === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`;
  });
  return parts.join(" ") + " Z";
})();

// Sun ray: extend from vantage along the selected bearing for ~5 km
// great-circle distance, project both endpoints. Distance is wide
// enough to clear Manhattan and land in the Hudson / NJ region.
const RAY_DISTANCE_M = 5000;
const EARTH_RADIUS_M = 6_371_000;

const COS_LAT_VANTAGE = Math.cos((VANTAGE_LAT * Math.PI) / 180);

function ray_endpoint_xy(az_deg: number): [number, number] {
  const az_rad = (az_deg * Math.PI) / 180;
  // Equirectangular small-distance forward calc:
  //   Δlat (rad) ≈ d * cos(az) / R
  //   Δlon (rad) ≈ d * sin(az) / (R * cos(lat))
  const d_over_r = RAY_DISTANCE_M / EARTH_RADIUS_M;
  const d_lat_rad = d_over_r * Math.cos(az_rad);
  const d_lon_rad = (d_over_r * Math.sin(az_rad)) / COS_LAT_VANTAGE;
  const end_lat = VANTAGE_LAT + (d_lat_rad * 180) / Math.PI;
  const end_lon = VANTAGE_LON + (d_lon_rad * 180) / Math.PI;
  return project(end_lon, end_lat);
}

// ---------- date helpers (NY-local)

// Stable date format: abbreviated month + day, no weekday. The
// year-sweep animation hammers this label many times per second; a
// "Wednesday, September 13" vs "Mon, May 5" width swing makes the
// whole layout shift visibly each frame. "May 17" — predictable
// max width — does not.
const FMT_NY_MONTH_DAY = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  month: "short",
  day: "numeric",
});

function doy_to_ny_noon(year: number, doy: number): Date {
  // Jan 1 NY-noon as a reference. NY noon is UTC 17:00 in standard
  // time, 16:00 in daylight time — either way, well clear of midnight
  // in either zone so the calendar day in NY is stable.
  return new Date(Date.UTC(year, 0, 1, 16, 0, 0) + doy * 86_400_000);
}

// ---------- ray geometry

// SVG y is inverted (down=+y). Azimuth 0° = north (up).
function az_unit_vec(az_deg: number): [number, number] {
  const r = (az_deg * Math.PI) / 180;
  return [Math.sin(r), -Math.cos(r)];
}

// ---------- props

interface event_marker {
  readonly doy: number;
  readonly amnh_label: "half" | "full";
  readonly datetime_utc: string;
  readonly label: string;
  /** NY-local time-of-day string (e.g. "8:13 PM EDT") for the published
      event moment. Shown in the chart readout when the scrubber is on
      this date. */
  readonly time_local: string;
}

export interface sunset_map_props {
  readonly year: number;
  readonly today_doy: number;
  /** SSR-determined initial selected day. Comes from the loader,
      which reads ?date=YYYY-MM-DD from the URL (or defaults to today_doy).
      Threading this through means the SSR HTML reflects the URL
      param — which is what makes the page-state JSON queryable
      via curl for closed-loop validation. */
  readonly initial_selected_doy: number;
  readonly grid_az_deg: number;
  readonly sunset_az_by_doy: ReadonlyArray<number>;
  readonly events: ReadonlyArray<event_marker>;
}

// ---------- component

export function SunsetMap({
  year,
  today_doy,
  initial_selected_doy,
  grid_az_deg,
  sunset_az_by_doy,
  events,
}: sunset_map_props) {
  // SSR and client agree on the initial state — the loader already
  // parsed ?date=YYYY-MM-DD. The URL is the single source of truth.
  const [selected_doy, set_selected_doy] =
    useState<number>(initial_selected_doy);
  const [dragging, set_dragging] = useState(false);
  const [animating, set_animating] = useState(false);
  const [played_once, set_played_once] = useState(false);
  const scrub_ref = useRef<SVGRectElement | null>(null);
  const figure_ref = useRef<HTMLElement | null>(null);
  const anim_handle_ref = useRef<number | null>(null);

  // ---------- year-sweep animation
  //
  // On first viewport entry, animate the ray sweeping through the
  // full year starting at today. ~10 seconds. Slows near each henge
  // so the alignment moments visually land. Cancels on any user
  // interaction or unmount.
  //
  // Honors prefers-reduced-motion: if set, skip the animation
  // entirely (the static today-state is correct already).

  const henge_doys = useMemo(() => events.map((e) => e.doy), [events]);

  const cancel_animation = useCallback(() => {
    if (anim_handle_ref.current !== null) {
      cancelAnimationFrame(anim_handle_ref.current);
      anim_handle_ref.current = null;
    }
    set_animating(false);
  }, []);

  // Easing function that gives ~half a second of dwell at each henge
  // by compressing time around days that aren't henge-adjacent. The
  // total wall-clock duration stays roughly constant; the perceived
  // pace varies.
  const make_doy_for_t = useCallback(() => {
    const start_doy = today_doy;
    // Build a piecewise-linear cumulative weight over the year:
    // 1.0 normally, 0.15 (= moves slower) within ±3 days of any henge.
    const weights = new Array(366);
    for (let d = 0; d < 366; d++) {
      let near = false;
      for (const h of henge_doys) {
        const delta = ((d - h + 365 + 182.5) % 365) - 182.5;
        if (Math.abs(delta) < 3) {
          near = true;
          break;
        }
      }
      weights[d] = near ? 0.18 : 1.0;
    }
    // Cumulative array of "time consumed up to each day, starting at start_doy"
    const cum = new Array(367);
    cum[0] = 0;
    for (let i = 0; i < 366; i++) {
      const d = (start_doy + i) % 365;
      cum[i + 1] = cum[i] + weights[d];
    }
    const total = cum[366];
    return (t: number): number => {
      const target = t * total;
      // Binary search for the index where cum[idx] crosses target.
      let lo = 0;
      let hi = 366;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (cum[mid] < target) lo = mid + 1;
        else hi = mid;
      }
      const idx = Math.max(0, lo - 1);
      return (start_doy + idx) % 365;
    };
  }, [today_doy, henge_doys]);

  const play_year = useCallback(() => {
    cancel_animation();
    const duration_ms = 12_000;
    const start_t = performance.now();
    const doy_for_t = make_doy_for_t();
    set_animating(true);

    const step = (now: number) => {
      const t = (now - start_t) / duration_ms;
      if (t >= 1) {
        set_selected_doy(today_doy);
        set_animating(false);
        set_played_once(true);
        anim_handle_ref.current = null;
        return;
      }
      set_selected_doy(Math.round(doy_for_t(t)));
      anim_handle_ref.current = requestAnimationFrame(step);
    };

    anim_handle_ref.current = requestAnimationFrame(step);
  }, [today_doy, make_doy_for_t, cancel_animation]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (played_once) return;

    // If the URL pinned a day (initial state isn't today's), skip the
    // auto-sweep — the user is looking at a specific date deliberately.
    if (initial_selected_doy !== today_doy) {
      set_played_once(true);
      return;
    }

    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (media.matches) {
      set_played_once(true);
      return;
    }

    if (!figure_ref.current) return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting && !played_once) {
            // Small delay so the page can settle before kicking off
            // the animation; less jarring than firing at first paint.
            setTimeout(() => play_year(), 350);
            observer.disconnect();
          }
        }
      },
      { threshold: 0.4 },
    );
    observer.observe(figure_ref.current);
    return () => observer.disconnect();
  }, [played_once, play_year]);

  // Any user interaction cancels the running animation.
  useEffect(() => () => cancel_animation(), [cancel_animation]);

  // Henge lock-on is driven by the engine's published events, NOT by
  // chart geometry. The chart's continuous bearing reading (az at
  // apparent alt = 0.5°) differs from the AMNH-published moment by
  // ~0.3° on Full Sun dates because Full Sun is defined at alt =
  // 0.77°, not 0.5°. Using gap_deg as the lock condition would miss
  // those dates. The engine's event list is the single source of
  // truth for which days are henges.
  const published_event = events.find((e) => e.doy === selected_doy) ?? null;
  const at_henge = published_event !== null;

  // On event days, the ray and az reading snap to the grid bearing —
  // AMNH says the sun is at 299.1° at the event moment, so the visual
  // must show that. The continuous chart measurement at alt = 0.5°
  // disagrees on Full Sun days (Full Sun is at alt = 0.77°), and we
  // refuse to let the chart visually contradict its own readout label.
  const az_continuous =
    sunset_az_by_doy[Math.max(0, Math.min(365, selected_doy))] ?? grid_az_deg;
  const az_selected = at_henge ? grid_az_deg : az_continuous;
  const gap_deg = grid_az_deg - az_selected;

  const selected_date = doy_to_ny_noon(year, selected_doy);
  const selected_label = FMT_NY_MONTH_DAY.format(selected_date);
  const is_today = selected_doy === today_doy;

  // Sun ray and grid reference line — endpoints computed via real
  // great-circle forward calc projected to pixel space, so the rays
  // align with the actual Manhattan polygon coordinates.
  const sun_end_xy = ray_endpoint_xy(az_selected);
  const sun_end = { x: sun_end_xy[0], y: sun_end_xy[1] };
  const grid_end_xy = ray_endpoint_xy(grid_az_deg);
  const grid_end = { x: grid_end_xy[0], y: grid_end_xy[1] };

  // ---------- scrubber pointer handlers

  const px_to_doy = (px: number) =>
    Math.round((Math.max(0, Math.min(MAP_W, px)) / MAP_W) * 365);
  const doy_to_px = (doy: number) => (doy / 365) * MAP_W;

  const handle_pointer = useCallback(
    (clientX: number, target: SVGRectElement | null) => {
      if (!target) return;
      const rect = target.getBoundingClientRect();
      const rel = ((clientX - rect.left) / rect.width) * MAP_W;
      set_selected_doy(px_to_doy(rel));
    },
    [],
  );

  const on_down = (e: React.PointerEvent<SVGRectElement>) => {
    cancel_animation();
    set_played_once(true);
    set_dragging(true);
    e.currentTarget.setPointerCapture(e.pointerId);
    handle_pointer(e.clientX, e.currentTarget);
  };
  const on_move = (e: React.PointerEvent<SVGRectElement>) => {
    if (!dragging) return;
    handle_pointer(e.clientX, e.currentTarget);
  };
  const on_up = (e: React.PointerEvent<SVGRectElement>) => {
    set_dragging(false);
    e.currentTarget.releasePointerCapture(e.pointerId);
  };

  // ---------- monthly sun-position trail (faint dots showing the
  // sun's sunset position at each month — a visual sweep so the
  // reader sees the year's arc without scrubbing).

  const month_ticks = useMemo(
    () => [
      { doy: 0, label: "Jan" },
      { doy: 31, label: "Feb" },
      { doy: 59, label: "Mar" },
      { doy: 90, label: "Apr" },
      { doy: 120, label: "May" },
      { doy: 151, label: "Jun" },
      { doy: 181, label: "Jul" },
      { doy: 212, label: "Aug" },
      { doy: 243, label: "Sep" },
      { doy: 273, label: "Oct" },
      { doy: 304, label: "Nov" },
      { doy: 334, label: "Dec" },
    ],
    [],
  );

  // Sweep arc: small markers at every-month sunset positions on a
  // shorter arc than the active ray so they don't compete.
  // (No monthly sweep arc on the map — it created a tangle of
  // overlapping labels on top of the island. The year scrubber
  // below conveys the same information cleanly.)

  return (
    <figure ref={figure_ref} className="relative">
      {/* Readout — a 3-column grid that does NOT reflow during the
          year-sweep animation. Date column is a fixed-min-width
          tabular-num display so "May 5" → "September 13" doesn't
          jitter the rest of the row. Controls live in their own
          right column, never collide with the date or status. */}
      <div className="mb-3 grid grid-cols-[auto_1fr_auto] items-baseline gap-x-5">
        <div className="flex items-baseline gap-x-3">
          <div className="text-[10px] uppercase tracking-[0.18em] text-stone-500 whitespace-nowrap">
            Sunset bearing
          </div>
          <div
            className="text-lg sm:text-xl font-semibold text-stone-100 tabular-nums min-w-[5.5rem]"
            aria-live="polite"
          >
            {selected_label}
          </div>
        </div>
        <div className="text-sm min-w-0 truncate">
          {published_event ? (
            <span>
              <span className="font-semibold text-amber-300">
                {published_event.label}
              </span>
              <span className="hidden sm:inline text-stone-400">
                {" "}at{" "}
                <span className="text-stone-200 font-medium tabular-nums">
                  {published_event.time_local}
                </span>
              </span>
            </span>
          ) : (
            <span className="text-stone-400 tabular-nums">
              <span className="text-stone-200 font-semibold">
                {az_selected.toFixed(2)}°
              </span>
              <span className="hidden sm:inline text-stone-500">
                {"  · "}
                {Math.abs(gap_deg).toFixed(2)}°{" "}
                {gap_deg > 0 ? "south" : "north"} of grid
              </span>
            </span>
          )}
        </div>
        <div className="flex items-center gap-3 text-[10px] uppercase tracking-wider text-stone-500 whitespace-nowrap">
          {!is_today && !animating && (
            <button
              type="button"
              onClick={() => {
                cancel_animation();
                set_selected_doy(today_doy);
              }}
              className="hover:text-amber-300 underline-offset-2 hover:underline"
            >
              Today
            </button>
          )}
          <button
            type="button"
            onClick={() => play_year()}
            disabled={animating}
            className="hover:text-amber-300 underline-offset-2 hover:underline disabled:opacity-40 disabled:hover:no-underline disabled:hover:text-stone-500"
          >
            {animating ? "Playing…" : "▶ Play year"}
          </button>
        </div>
      </div>
      {/* Map + overlay wrapper. ai2html pattern: the SVG carries the
          stretchy graphics (water, island, ray, sun, scrubber rails);
          all text labels are real DOM siblings positioned by % of the
          viewBox. This keeps every label at a fixed CSS px size, so
          "GRID BEARING 299.1°" and "5th & 42nd" stay legible on a
          phone instead of shrinking to 4 px when the SVG scales down.
          Positions use the SVG's known viewBox dimensions
          (MAP_W × TOTAL_H) — the SVG renders w-full h-auto, so its
          bounding box matches this wrapper exactly. */}
      <div className="relative">
      <svg
        viewBox={`0 0 ${MAP_W} ${TOTAL_H}`}
        className="block w-full h-auto"
        role="img"
        aria-label={`Manhattan top-down map showing the sun's sunset bearing on ${selected_label}. Drag the timeline below to change the date.`}
      >
        <defs>
          {/* Water — subtle radial depth from a brighter spot near
              the island's center down to dark at the edges. Reads as
              "this is water around the city" instead of "this is a
              black rectangle." */}
          <radialGradient
            id="water_grad"
            cx={`${(VANTAGE.x / MAP_W) * 100}%`}
            cy={`${(VANTAGE.y / MAP_H) * 100}%`}
            r="75%"
          >
            <stop offset="0%" stopColor="rgb(14 18 26)" />
            <stop offset="60%" stopColor="rgb(8 11 17)" />
            <stop offset="100%" stopColor="rgb(4 6 10)" />
          </radialGradient>
          {/* Island — subtle radial warmth so the polygon reads as a
              landmass with depth, not a flat shape. */}
          <radialGradient
            id="island_grad"
            cx="50%"
            cy="50%"
            r="60%"
          >
            <stop offset="0%" stopColor="rgb(28 26 24)" />
            <stop offset="100%" stopColor="rgb(18 17 16)" />
          </radialGradient>
          {/* Island drop shadow for depth */}
          <filter id="island_shadow" x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur in="SourceAlpha" stdDeviation="3" />
            <feOffset dx="0" dy="2" result="offsetblur" />
            <feComponentTransfer>
              <feFuncA type="linear" slope="0.4" />
            </feComponentTransfer>
            <feMerge>
              <feMergeNode />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
          {/* Sun — multi-stop glow with a bright core. Reads as the
              sun on the horizon, not a flat circle. */}
          <radialGradient id="sun_glow" cx="0.5" cy="0.5" r="0.5">
            <stop offset="0%" stopColor="rgb(255 245 200 / 1)" />
            <stop offset="15%" stopColor="rgb(255 220 130 / 0.95)" />
            <stop offset="40%" stopColor="rgb(252 200 90 / 0.5)" />
            <stop offset="75%" stopColor="rgb(252 180 70 / 0.15)" />
            <stop offset="100%" stopColor="rgb(252 180 70 / 0)" />
          </radialGradient>
          {/* Beam-of-light glow under the ray line */}
          <filter id="ray_glow">
            <feGaussianBlur stdDeviation="2.5" />
          </filter>
          {/* Ray gradient: bright at the SUN end (light source),
              tapering toward the vantage. Read as "sunlight arrives
              from the WNW." Endpoints assigned per-render via
              gradientUnits=userSpaceOnUse + dynamic x1/y1/x2/y2. */}
          <linearGradient
            id="ray_grad"
            x1={sun_end.x}
            y1={sun_end.y}
            x2={VANTAGE.x}
            y2={VANTAGE.y}
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor="rgb(252 211 77 / 0.95)" />
            <stop offset="100%" stopColor="rgb(252 211 77 / 0.35)" />
          </linearGradient>
          <marker
            id="arrow"
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="6"
            markerHeight="6"
            orient="auto-start-reverse"
          >
            <path d="M 0 0 L 10 5 L 0 10 z" fill="rgb(252 211 77)" />
          </marker>
        </defs>

        {/* Water — gradient depth */}
        <rect width={MAP_W} height={MAP_H} fill="url(#water_grad)" />

        {/* ---------- Manhattan island — real NYC Open Data polygon,
            with a soft drop shadow for depth and a subtle radial
            warmth so it reads as land, not flat geometry. */}
        <path
          d={MANHATTAN_PATH}
          fill="url(#island_grad)"
          stroke="rgb(180 170 160 / 0.35)"
          strokeWidth={0.6}
          strokeLinejoin="round"
          filter="url(#island_shadow)"
        />

        {/* Water labels moved to the DOM overlay below the SVG. */}

        {/* ---------- compass — proper rose, top-right corner */}
        <g transform={`translate(${MAP_W - 36} 36)`}>
          {/* outer circle */}
          <circle r={16} fill="none" stroke="rgb(120 113 108 / 0.4)" strokeWidth={0.5} />
          {/* N arrow */}
          <line x1={0} y1={-12} x2={0} y2={6} stroke="rgb(214 211 209)" strokeWidth={0.8} />
          <polygon points="0,-15 -3.5,-7 3.5,-7" fill="rgb(214 211 209)" />
          {/* cardinal ticks */}
          <line x1={-16} y1={0} x2={-13} y2={0} stroke="rgb(120 113 108)" strokeWidth={0.5} />
          <line x1={13} y1={0} x2={16} y2={0} stroke="rgb(120 113 108)" strokeWidth={0.5} />
          <line x1={0} y1={13} x2={0} y2={16} stroke="rgb(120 113 108)" strokeWidth={0.5} />
          {/* N label moved to the DOM overlay (stays legible at all viewport widths). */}
        </g>

        {/* ---------- grid bearing reference line (cross-street
            direction from the vantage) */}
        <line
          x1={VANTAGE.x}
          y1={VANTAGE.y}
          x2={grid_end.x}
          y2={grid_end.y}
          stroke="rgb(214 211 209 / 0.45)"
          strokeWidth={1}
          strokeDasharray="6 4"
        />
        {/* Grid label is in the DOM overlay below the SVG. */}

        {/* ---------- direction of sunlight at sunset
            Drawn FROM the sun TOWARD the vantage. Two strokes —
            a wider soft blur underneath (the BEAM), then a crisp
            line on top (the AXIS). The combination reads as light,
            not as a vector. */}
        <line
          x1={sun_end.x}
          y1={sun_end.y}
          x2={VANTAGE.x}
          y2={VANTAGE.y}
          stroke={at_henge ? "rgb(252 211 77 / 0.55)" : "rgb(252 211 77 / 0.25)"}
          strokeWidth={at_henge ? 8 : 5}
          strokeLinecap="round"
          filter="url(#ray_glow)"
        />
        <line
          x1={sun_end.x}
          y1={sun_end.y}
          x2={VANTAGE.x}
          y2={VANTAGE.y}
          stroke={at_henge ? "rgb(252 211 77)" : "url(#ray_grad)"}
          strokeWidth={at_henge ? 2 : 1.4}
          strokeLinecap="round"
          markerEnd="url(#arrow)"
        />
        {/* Sun on the horizon — large halo with a bright core, no
            hard disc edge. */}
        <circle cx={sun_end.x} cy={sun_end.y} r={36} fill="url(#sun_glow)" />
        <circle cx={sun_end.x} cy={sun_end.y} r={4} fill="rgb(255 250 220)" />

        {/* ---------- vantage marker — concentric rings + bright
            center, reads as a "you are here" / radar ping. The outer
            ring sits just outside the inner ring so the eye can
            register the layering at any zoom. */}
        <circle
          cx={VANTAGE.x}
          cy={VANTAGE.y}
          r={11}
          fill="none"
          stroke="rgb(252 211 77 / 0.18)"
          strokeWidth={1}
        />
        <circle
          cx={VANTAGE.x}
          cy={VANTAGE.y}
          r={6.5}
          fill="none"
          stroke="rgb(252 211 77 / 0.5)"
          strokeWidth={1}
        />
        <circle cx={VANTAGE.x} cy={VANTAGE.y} r={3.5} fill="rgb(252 211 77)" />
        {/* "5th & 42nd" pin label is in the DOM overlay below. */}

        {/* ---------- scrubber strip */}
        <g transform={`translate(0 ${MAP_H + 24})`}>
          <rect
            x={0}
            y={SCRUB_H / 2 - 1}
            width={MAP_W}
            height={2}
            fill="rgb(68 64 60)"
          />

          {events.map((e) => (
            <circle
              key={e.datetime_utc}
              cx={doy_to_px(e.doy)}
              cy={SCRUB_H / 2}
              r={5}
              fill="rgb(252 211 77)"
            />
          ))}

          {/* Today marker (white tick) */}
          <line
            x1={doy_to_px(today_doy)}
            x2={doy_to_px(today_doy)}
            y1={SCRUB_H / 2 - 12}
            y2={SCRUB_H / 2 + 12}
            stroke="rgb(214 211 209)"
            strokeWidth={1}
          />

          {/* Selected handle */}
          <line
            x1={doy_to_px(selected_doy)}
            x2={doy_to_px(selected_doy)}
            y1={SCRUB_H / 2 - 18}
            y2={SCRUB_H / 2 + 18}
            stroke="rgb(252 211 77)"
            strokeWidth={2}
          />
          <circle
            cx={doy_to_px(selected_doy)}
            cy={SCRUB_H / 2}
            r={7}
            fill="rgb(252 211 77)"
            stroke="rgb(10 10 12)"
            strokeWidth={2}
          />

          {/* Month tick labels are in the DOM overlay below the SVG. */}

          <rect
            ref={scrub_ref}
            x={0}
            y={0}
            width={MAP_W}
            height={SCRUB_H}
            fill="transparent"
            style={{
              cursor: dragging ? "grabbing" : "grab",
              touchAction: "none",
            }}
            onPointerDown={on_down}
            onPointerMove={on_move}
            onPointerUp={on_up}
            onPointerCancel={on_up}
          />
        </g>
      </svg>

      {/* ai2html overlay layer — all text labels at fixed CSS px sizes,
          positioned by % of the SVG viewBox. Every coordinate matches
          the original SVG <text> position so the labels land in the
          same place; only the rendered font-size is now independent
          of viewport width. */}
      <div className="absolute inset-0 pointer-events-none">
        {/* GRID BEARING — top-left */}
        <div
          className="absolute text-[10px] uppercase tracking-[0.12em] text-stone-300/70 whitespace-nowrap"
          style={{
            left: `${(20 / MAP_W) * 100}%`,
            top: `${(16 / TOTAL_H) * 100}%`,
          }}
        >
          GRID BEARING {grid_az_deg.toFixed(1)}°
        </div>

        {/* N compass label — top-right, above the rosette */}
        <div
          className="absolute text-[10px] font-semibold tracking-[0.05em] text-stone-300"
          style={{
            left: `${((MAP_W - 36) / MAP_W) * 100}%`,
            top: `${(10 / TOTAL_H) * 100}%`,
            transform: "translateX(-50%)",
          }}
        >
          N
        </div>

        {/* "5th & 42nd" — to the right of the vantage marker */}
        <div
          className="absolute text-[11px] text-stone-300 whitespace-nowrap"
          style={{
            left: `${((VANTAGE.x + 12) / MAP_W) * 100}%`,
            top: `${((VANTAGE.y - 6) / TOTAL_H) * 100}%`,
          }}
        >
          5th &amp; 42nd
        </div>

        {/* HUDSON RIVER — bottom-left of the map area */}
        <div
          className="absolute text-[9px] uppercase tracking-[0.18em] text-stone-500"
          style={{
            left: `${(20 / MAP_W) * 100}%`,
            top: `${((MAP_H - 22) / TOTAL_H) * 100}%`,
          }}
        >
          HUDSON RIVER
        </div>

        {/* EAST RIVER — bottom-right of the map area */}
        <div
          className="absolute text-[9px] uppercase tracking-[0.18em] text-stone-500 whitespace-nowrap"
          style={{
            right: `${(20 / MAP_W) * 100}%`,
            top: `${((MAP_H - 22) / TOTAL_H) * 100}%`,
          }}
        >
          EAST RIVER
        </div>

        {/* Month ticks — under the scrubber rail */}
        {month_ticks.map((t) => (
          <div
            key={t.label}
            className="absolute text-[10px] text-stone-500"
            style={{
              left: `${(doy_to_px(t.doy) / MAP_W) * 100}%`,
              top: `${((MAP_H + 24 + SCRUB_H - 14) / TOTAL_H) * 100}%`,
            }}
          >
            {t.label}
          </div>
        ))}
      </div>
      </div>
    </figure>
  );
}
