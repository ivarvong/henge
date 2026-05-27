// /survey — interactive map of the manual eyes-on-imagery survey
// against Esri World Imagery (high-res NYC aerial). Verification
// tool: visually confirm that the 4-corner pins for each of the
// AMNH-canonical canyons land on the actual building edges. Used
// to lock in survey data before it becomes the canonical bearing
// source.
//
// Architecture exception: the map is intrinsically interactive
// (pan/zoom into building corners is the whole point), so this
// route hydrates Leaflet client-side from CDN. The DATA path
// stays SSR: all four surveys + per-canyon derived bearings get
// computed in the loader and embedded as a <script id="survey-data">
// JSON block. The client script does only rendering. This means
// the survey arithmetic is the SAME number SSR'd into the HTML
// and consumed by the map — closed-loop validation still works
// (curl + jq on the JSON proves the numbers).

import type { Route } from "./+types/survey";
import type { LinksFunction } from "react-router";
import {
  Article,
  Dek,
  Eyebrow,
  Hed,
  MetadataLine,
  Section,
  Source,
} from "@hengenyc/ui";
import user_survey from "../data/user_survey.json";

// Leaflet loads from CDN. Its CSS goes through this route's links()
// export so React Router emits the <link> into <head> identically on
// server and client; its JS is injected by the client init script
// (below). Rendering <link>/<script async> inside the component body
// instead makes React 19 hoist them as resources, which mismatches on
// hydration and regenerates the map container — React error #418.
const LEAFLET_CSS = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css";
const LEAFLET_CSS_INTEGRITY =
  "sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=";

export const links: LinksFunction = () => [
  {
    rel: "stylesheet",
    href: LEAFLET_CSS,
    integrity: LEAFLET_CSS_INTEGRITY,
    crossOrigin: "anonymous",
  },
];

// ---------- geometry helpers (pure functions, identical math to
// scripts/build_canyon_data.py we'll write next)

const DEG = Math.PI / 180;
const RAD = 180 / Math.PI;
const EARTH_R_M = 6371008.8;

function bearing_deg(p1: readonly [number, number], p2: readonly [number, number]): number {
  const [lat1, lon1] = [p1[0] * DEG, p1[1] * DEG];
  const [lat2, lon2] = [p2[0] * DEG, p2[1] * DEG];
  const dlon = lon2 - lon1;
  const y = Math.sin(dlon) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dlon);
  return (Math.atan2(y, x) * RAD + 360) % 360;
}

function haversine_m(p1: readonly [number, number], p2: readonly [number, number]): number {
  const [lat1, lon1] = [p1[0] * DEG, p1[1] * DEG];
  const [lat2, lon2] = [p2[0] * DEG, p2[1] * DEG];
  const dlat = lat2 - lat1;
  const dlon = lon2 - lon1;
  const a =
    Math.sin(dlat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dlon / 2) ** 2;
  return 2 * EARTH_R_M * Math.asin(Math.sqrt(a));
}

function midpoint(
  p1: readonly [number, number],
  p2: readonly [number, number],
): [number, number] {
  return [(p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2];
}

// ---------- types

type lat_lon = readonly [number, number];

interface street_pins {
  readonly NW: lat_lon;
  readonly NE: lat_lon;
  readonly SW: lat_lon;
  readonly SE: lat_lon;
}

interface street_view {
  readonly id: string;
  readonly label: string;
  readonly pins: street_pins;
  readonly bearing_centerline_deg: number;
  readonly bearing_north_deg: number;
  readonly bearing_south_deg: number;
  readonly n_s_spread_deg: number;
  readonly width_east_m: number;
  readonly width_west_m: number;
  readonly length_m: number;
  readonly center_east: lat_lon;
  readonly center_west: lat_lon;
}

// Leaflet expects bounds as [[south_lat, west_lon], [north_lat, east_lon]]
type lat_lon_bounds = readonly [lat_lon, lat_lon];

type focus_mode = "all" | "street" | "corner";
type corner_id = "NW" | "NE" | "SW" | "SE";

interface focus_view {
  readonly mode: focus_mode;
  readonly resolved: boolean;
  readonly street_id: string | null;
  readonly corner: corner_id | null;
  readonly bounds_lat_lon: lat_lon_bounds; // what Leaflet should fit
  readonly label: string;
  readonly raw_query: {
    readonly street: string | null;
    readonly corner: string | null;
  };
}

interface survey_view_model {
  readonly streets: ReadonlyArray<street_view>;
  readonly mean_bearing_deg: number;
  readonly sigma_bearing_deg: number;
  readonly spread_bearing_deg: number;
  readonly amnh_published_deg: number;
  readonly focus: focus_view;
  readonly bare: boolean;
}

const STREET_LABELS: Record<string, string> = {
  w14: "14th Street",
  w23: "23rd Street",
  w34: "34th Street",
  w42: "42nd Street",
  w57: "57th Street",
};

function compute_street(id: string, pins: street_pins): street_view {
  const center_east = midpoint(pins.NE, pins.SE);
  const center_west = midpoint(pins.NW, pins.SW);
  const b_north = bearing_deg(pins.NE, pins.NW);
  const b_south = bearing_deg(pins.SE, pins.SW);
  const b_center = bearing_deg(center_east, center_west);
  return {
    id,
    label: STREET_LABELS[id] ?? id,
    pins,
    bearing_centerline_deg: b_center,
    bearing_north_deg: b_north,
    bearing_south_deg: b_south,
    n_s_spread_deg: Math.abs(b_north - b_south),
    width_east_m: haversine_m(pins.NE, pins.SE),
    width_west_m: haversine_m(pins.NW, pins.SW),
    length_m: haversine_m(center_east, center_west),
    center_east,
    center_west,
  };
}

// ---------- loader

interface raw_street_pins {
  NW: number[];
  NE: number[];
  SW: number[];
  SE: number[];
}

function narrow_pin(arr: number[]): lat_lon {
  if (arr.length !== 2) throw new Error("pin must be [lat, lon]");
  return [arr[0], arr[1]] as const;
}

function narrow_pins(p: raw_street_pins): street_pins {
  return {
    NW: narrow_pin(p.NW),
    NE: narrow_pin(p.NE),
    SW: narrow_pin(p.SW),
    SE: narrow_pin(p.SE),
  };
}

// ---------- focus resolution
//
// URL contract — both params optional, fall through to safe defaults:
//   /survey                          → all 4 canyons fitted (default)
//   /survey?street=w42               → just W 42, polygon-fitted with padding
//   /survey?street=w42&corner=NE     → tight box on the W 42 NE pin (±25 m)
//
// All three modes drive the embedded JSON; the client picks up
// focus.bounds_lat_lon and calls map.fitBounds(). The same SSR
// computation runs whether or not a browser ever loads — a curl
// against /survey?street=w42&corner=NE returns a JSON block with
// exactly the bbox the screenshot will frame.

const CORNER_HALFSPAN_M = 25; // ±25 m around a single corner pin

function pin_bbox(p: lat_lon, halfspan_m: number): lat_lon_bounds {
  // Equirectangular approximation — fine at NYC scale, simpler
  // than a geodesic destination and accurate to << 1 m here.
  const METERS_PER_DEG_LAT = 111_320;
  const dlat = halfspan_m / METERS_PER_DEG_LAT;
  const dlon =
    halfspan_m / (METERS_PER_DEG_LAT * Math.cos(p[0] * DEG));
  return [
    [p[0] - dlat, p[1] - dlon] as const,
    [p[0] + dlat, p[1] + dlon] as const,
  ];
}

function points_bbox(
  points: ReadonlyArray<lat_lon>,
  pad_frac: number = 0.15,
): lat_lon_bounds {
  let s = Infinity, w = Infinity, n = -Infinity, e = -Infinity;
  for (const [lat, lon] of points) {
    if (lat < s) s = lat;
    if (lat > n) n = lat;
    if (lon < w) w = lon;
    if (lon > e) e = lon;
  }
  const pad_lat = (n - s) * pad_frac;
  const pad_lon = (e - w) * pad_frac;
  return [
    [s - pad_lat, w - pad_lon] as const,
    [n + pad_lat, e + pad_lon] as const,
  ];
}

function resolve_focus(
  streets: ReadonlyArray<street_view>,
  raw_street: string | null,
  raw_corner: string | null,
): focus_view {
  // Default: all canyons.
  const all_points = streets.flatMap((s) => [
    s.pins.NW,
    s.pins.NE,
    s.pins.SW,
    s.pins.SE,
  ]);
  const all_bounds = points_bbox(all_points, 0.1);
  const default_focus: focus_view = {
    mode: "all",
    resolved: true,
    street_id: null,
    corner: null,
    bounds_lat_lon: all_bounds,
    label: "All five canyons",
    raw_query: { street: raw_street, corner: raw_corner },
  };

  if (!raw_street) return default_focus;

  const street_id = raw_street.toLowerCase();
  const s = streets.find((x) => x.id === street_id);
  if (!s) {
    return {
      ...default_focus,
      resolved: false,
      raw_query: { street: raw_street, corner: raw_corner },
    };
  }

  if (raw_corner) {
    const c = raw_corner.toUpperCase();
    if (c !== "NW" && c !== "NE" && c !== "SW" && c !== "SE") {
      return {
        mode: "street",
        resolved: false,
        street_id: s.id,
        corner: null,
        bounds_lat_lon: points_bbox(
          [s.pins.NW, s.pins.NE, s.pins.SW, s.pins.SE],
          0.2,
        ),
        label: `${s.label} (invalid corner: ${raw_corner})`,
        raw_query: { street: raw_street, corner: raw_corner },
      };
    }
    const pin = s.pins[c as corner_id];
    return {
      mode: "corner",
      resolved: true,
      street_id: s.id,
      corner: c as corner_id,
      bounds_lat_lon: pin_bbox(pin, CORNER_HALFSPAN_M),
      label: `${s.label} · ${c} corner (±${CORNER_HALFSPAN_M} m)`,
      raw_query: { street: raw_street, corner: raw_corner },
    };
  }

  return {
    mode: "street",
    resolved: true,
    street_id: s.id,
    corner: null,
    bounds_lat_lon: points_bbox(
      [s.pins.NW, s.pins.NE, s.pins.SW, s.pins.SE],
      0.2,
    ),
    label: s.label,
    raw_query: { street: raw_street, corner: raw_corner },
  };
}

export function loader({ request }: Route.LoaderArgs): survey_view_model {
  const raw = user_survey as unknown as {
    streets: Record<string, raw_street_pins>;
  };
  // Display in geographic south-to-north order so the table reads
  // like the canyons stack on the island.
  const order = ["w14", "w23", "w34", "w42", "w57"];
  const streets = order
    .filter((id) => raw.streets[id])
    .map((id) => compute_street(id, narrow_pins(raw.streets[id])));

  const bearings = streets.map((s) => s.bearing_centerline_deg);
  const mean = bearings.reduce((a, b) => a + b, 0) / bearings.length;
  const variance =
    bearings.reduce((a, b) => a + (b - mean) ** 2, 0) / bearings.length;

  const url = new URL(request.url);
  const focus = resolve_focus(
    streets,
    url.searchParams.get("street"),
    url.searchParams.get("corner"),
  );

  return {
    streets,
    mean_bearing_deg: mean,
    sigma_bearing_deg: Math.sqrt(variance),
    spread_bearing_deg: Math.max(...bearings) - Math.min(...bearings),
    amnh_published_deg: 299.1,
    focus,
    bare: url.searchParams.get("bare") === "1",
  };
}

// ---------- meta

export function meta(_args: Route.MetaArgs) {
  return [
    { title: "Survey verification map · henge.nyc" },
    {
      name: "description",
      content:
        "Manual eyes-on-imagery survey of the five AMNH-recommended Manhattanhenge canyons, plotted over Esri World Imagery.",
    },
    { name: "robots", content: "noindex" },
  ];
}

// ---------- helpers

function fmt_deg(d: number): string {
  return `${d.toFixed(3)}°`;
}
function fmt_m(m: number): string {
  return `${m.toFixed(1)} m`;
}

// ---------- component

export default function Survey({ loaderData }: Route.ComponentProps) {
  const data = loaderData;

  // Embedded JSON is the SOURCE OF TRUTH the client script picks
  // up. Anything visible in the map comes through this block —
  // a curl + jq pipeline can validate the survey's arithmetic
  // without rendering React or initializing Leaflet.
  const survey_json = JSON.stringify(data);

  // Bare mode: map fills the entire viewport, no page chrome.
  // For verification screenshots — the map gets every pixel.
  if (data.bare) {
    return (
      <>
        <div
          id="survey-map"
          className="h-screen w-screen bg-stone-950"
        />
        <div className="pointer-events-none fixed left-3 top-3 rounded-sm bg-stone-950/85 px-3 py-2 font-mono text-[11px] leading-tight text-amber-300">
          <div className="text-stone-200">{data.focus.label}</div>
          {data.focus.mode === "corner" && data.focus.street_id && (
            <div className="mt-0.5 text-stone-400">
              centerline{" "}
              {data.streets
                .find((s) => s.id === data.focus.street_id)
                ?.bearing_centerline_deg.toFixed(4)}
              °
            </div>
          )}
        </div>
        <script
          id="survey-data"
          type="application/json"
          dangerouslySetInnerHTML={{ __html: survey_json }}
        />
        <script dangerouslySetInnerHTML={{ __html: SURVEY_MAP_SCRIPT }} />
      </>
    );
  }

  return (
    <Article className="max-w-4xl">
      <Eyebrow>survey verification</Eyebrow>
      <Hed level={1} className="mt-3">
        Eyes-on-imagery survey, five canyons
      </Hed>
      <Dek className="mt-5">
        Four pins per canyon (NW, SW, NE, SE) at the building corners
        that frame each canyon, dropped in Google Maps satellite view
        and overlaid here on Esri World Imagery. The bearings used
        elsewhere on the site derive from these pins.
      </Dek>

      <MetadataLine className="mt-6">
        {data.streets.length} canyons surveyed · mean bearing{" "}
        {fmt_deg(data.mean_bearing_deg)} · σ{" "}
        {data.sigma_bearing_deg.toFixed(4)}° · AMNH published{" "}
        {fmt_deg(data.amnh_published_deg)}
      </MetadataLine>

      <MetadataLine className="mt-2">
        <span className="text-stone-400">Focus:</span>{" "}
        {data.focus.label}
        {!data.focus.resolved && (
          <span className="text-amber-300">
            {" "}
            (invalid URL params — falling back)
          </span>
        )}
        {data.focus.mode !== "all" && (
          <>
            {" · "}
            <a
              href="/survey"
              className="text-stone-400 underline-offset-2 hover:text-amber-300 hover:underline"
            >
              reset to all
            </a>
          </>
        )}
      </MetadataLine>

      <div
        id="survey-map"
        className="mt-10 h-[70vh] w-full overflow-hidden rounded-sm border border-stone-900 bg-stone-950"
      />

      <Source>
        Basemap: Esri World Imagery (free attribution-licensed
        aerial). Pins: manual eyes-on-imagery survey, May 2026.
      </Source>

      <Section gap="tight">
        <Hed level={3}>Per-canyon survey results</Hed>
        <table className="mt-6 w-full text-sm">
          <thead>
            <tr className="text-left text-[10px] uppercase tracking-wider text-stone-600">
              <th className="pb-2 pr-3 font-medium">Canyon</th>
              <th className="pb-2 pr-3 font-medium">Centerline</th>
              <th className="pb-2 pr-3 font-medium">N-S spread</th>
              <th className="pb-2 pr-3 font-medium">Width E → W</th>
              <th className="pb-2 pr-3 font-medium">Length</th>
              <th className="pb-2 pr-3 text-right font-medium">
                Δ from AMNH 299.1°
              </th>
            </tr>
          </thead>
          <tbody>
            {data.streets.map((s) => {
              const delta = s.bearing_centerline_deg - data.amnh_published_deg;
              return (
                <tr
                  key={s.id}
                  className="border-t border-stone-900 align-top text-stone-200"
                >
                  <td className="py-3 pr-3 font-medium">{s.label}</td>
                  <td className="py-3 pr-3 font-mono">
                    {fmt_deg(s.bearing_centerline_deg)}
                  </td>
                  <td className="py-3 pr-3 font-mono text-stone-400">
                    {s.n_s_spread_deg.toFixed(4)}°
                  </td>
                  <td className="py-3 pr-3 font-mono text-stone-400">
                    {fmt_m(s.width_east_m)} → {fmt_m(s.width_west_m)}
                  </td>
                  <td className="py-3 pr-3 font-mono text-stone-400">
                    {fmt_m(s.length_m)}
                  </td>
                  <td className="py-3 pr-3 text-right font-mono">
                    <span
                      className={
                        Math.abs(delta) <= 0.04
                          ? "text-stone-200"
                          : "text-amber-300"
                      }
                    >
                      {delta >= 0 ? "+" : ""}
                      {delta.toFixed(4)}°
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Section>

      <Section gap="tight">
        <p className="text-[12px] leading-relaxed text-stone-500">
          The N-S spread is the angle between the north building
          line (NE → NW) and the south building line (SE → SW). A
          perfectly parallel canyon would read zero. Values under
          0.01° place the two building faces&rsquo; bearings within
          one part in 10,000 of one another.
        </p>
      </Section>

      <script
        id="survey-data"
        type="application/json"
        dangerouslySetInnerHTML={{ __html: survey_json }}
      />

      <script
        // The renderer. Inlined because the survey is tiny enough
        // that a separate JS chunk would cost more than it saves.
        dangerouslySetInnerHTML={{ __html: SURVEY_MAP_SCRIPT }}
      />
    </Article>
  );
}

// Pure client-side renderer. Reads the SSR-emitted survey JSON,
// waits for Leaflet to load, paints polygons + centerline rays +
// per-corner dots over Esri World Imagery.
//
// Kept as a const string (not a separate file) so the route is
// self-contained — easier to read top-to-bottom.
const SURVEY_MAP_SCRIPT = `
(function () {
  function init() {
    if (typeof window.L === 'undefined') {
      return setTimeout(init, 80);
    }
    var el = document.getElementById('survey-map');
    var dataEl = document.getElementById('survey-data');
    if (!el || !dataEl) return;
    var data;
    try { data = JSON.parse(dataEl.textContent || '{}'); }
    catch (e) { return; }
    if (!data.streets || !data.streets.length) return;

    var L = window.L;
    var map = L.map(el, {
      zoomControl: true,
      attributionControl: true,
      preferCanvas: true,
    });

    // Esri World Imagery — free, requires attribution. High-res
    // over NYC (sub-meter where it matters).
    L.tileLayer(
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      {
        maxZoom: 19,
        attribution:
          'Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community',
      },
    ).addTo(map);

    var ACCENT = '#fcd34d';
    var WALL = '#a8a29e';
    var FILL = '#fcd34d';
    var RETICLE = '#ef4444';   // red, for the focused corner — high contrast vs imagery

    var focused = data.focus.mode === 'corner'
      ? { street: data.focus.street_id, corner: data.focus.corner }
      : null;

    data.streets.forEach(function (s) {
      var p = s.pins;
      var isFocusedStreet = focused && focused.street === s.id;
      // building corner pins. Larger + reticle on the focused one.
      [['NW', p.NW], ['NE', p.NE], ['SW', p.SW], ['SE', p.SE]].forEach(function (kv) {
        var label = kv[0];
        var pt = kv[1];
        var isFocusedPin = isFocusedStreet && focused.corner === label;
        L.circleMarker(pt, {
          radius: isFocusedPin ? 9 : 6,
          color: isFocusedPin ? RETICLE : '#fff',
          weight: isFocusedPin ? 3 : 2,
          fillColor: FILL,
          fillOpacity: 1,
        })
          .bindTooltip(s.id.toUpperCase() + ' ' + label, { permanent: false, direction: 'top' })
          .addTo(map);
        if (isFocusedPin) {
          // Crosshair lines through the focused pin so the eye lands on it.
          // 4 m crosshair (extends a few meters in lat/lon at NYC scale).
          var dLat = 0.000040;  // ~4.4 m N-S
          var dLon = 0.000053;  // ~4.5 m E-W at lat ≈ 40.75
          L.polyline([[pt[0] - dLat, pt[1]], [pt[0] + dLat, pt[1]]], {
            color: RETICLE, weight: 2, opacity: 0.9,
          }).addTo(map);
          L.polyline([[pt[0], pt[1] - dLon], [pt[0], pt[1] + dLon]], {
            color: RETICLE, weight: 2, opacity: 0.9,
          }).addTo(map);
        }
      });

      // canyon rectangle: NW -> NE -> SE -> SW -> NW
      var ring = [p.NW, p.NE, p.SE, p.SW, p.NW];
      L.polygon(ring, {
        color: ACCENT,
        weight: 1,
        opacity: 0.9,
        fillColor: ACCENT,
        fillOpacity: 0.12,
      }).addTo(map);

      // explicit building lines
      L.polyline([p.NE, p.NW], { color: WALL, weight: 2, opacity: 0.85, dashArray: '6 4' }).addTo(map);
      L.polyline([p.SE, p.SW], { color: WALL, weight: 2, opacity: 0.85, dashArray: '6 4' }).addTo(map);

      // canyon centerline (the bearing we actually use)
      L.polyline([s.center_east, s.center_west], {
        color: ACCENT,
        weight: 3,
        opacity: 0.95,
      })
        .bindTooltip(
          s.label + ' centerline · ' + s.bearing_centerline_deg.toFixed(3) + '°',
          { permanent: false, direction: 'top' },
        )
        .addTo(map);

      // label at the eastern end (where the vantage stands)
      var labelHTML =
        '<div style="font-family: ui-sans-serif, system-ui, -apple-system; ' +
        'font-size: 11px; line-height: 1.2; color: #fcd34d; ' +
        'background: rgba(28,25,23,0.85); padding: 4px 7px; ' +
        'border: 1px solid rgba(252,211,77,0.4); border-radius: 2px; ' +
        'white-space: nowrap;">' +
        '<strong>' + s.label + '</strong><br/>' +
        s.bearing_centerline_deg.toFixed(3) + '°' +
        '</div>';
      L.marker(p.NE, {
        icon: L.divIcon({
          html: labelHTML,
          className: '',
          iconSize: [0, 0],
          iconAnchor: [-8, 8],
        }),
      }).addTo(map);

    });

    // The SSR loader resolved exactly which bbox to frame, given
    // the URL params (?street=, ?corner=). We trust its math; the
    // map's only job here is to render it.
    var b = data.focus.bounds_lat_lon;
    var fitBounds = L.latLngBounds(b[0], b[1]);
    map.fitBounds(fitBounds, { padding: [16, 16] });
  }

  function boot() {
    // Inject Leaflet from CDN if it isn't already present, then run
    // init — which polls for window.L until the script has loaded.
    if (typeof window.L === 'undefined' && !document.getElementById('leaflet-js')) {
      var s = document.createElement('script');
      s.id = 'leaflet-js';
      s.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
      s.integrity = 'sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=';
      s.crossOrigin = 'anonymous';
      document.head.appendChild(s);
    }
    init();
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
`;
