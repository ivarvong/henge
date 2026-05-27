// /og.png — dynamic Open Graph preview rendered by Satori + resvg-wasm
// via workers-og. Editorial restraint: dark background, serif headline,
// structured date/time, source line at the foot. No sunset-gradient
// drama; the type does the work.
//
// Cached at the edge for 5 minutes.
//
// Gotchas:
//  - Materialize the body to an ArrayBuffer before returning (RR v7
//    loader path terminates the Worker before workers-og's stream
//    flushes; direct return gives a 200 with empty body).
//  - Satori needs explicit display:flex on every multi-child div, and
//    whitespace between tags counts as a child node — keep the HTML
//    single-line-per-tag.
//  - The root container MUST be explicit `width:1200px; height:630px`
//    (not `100%`). Percentage sizing on the root produces a ~36 px
//    transparent strip on the right of the rendered PNG — Satori's
//    layout doesn't quite settle into the declared canvas. Explicit
//    pixel dimensions on the root fill the frame.

import { ImageResponse, loadGoogleFont } from "workers-og";
import { AMNH_AZIMUTH_DEG } from "@hengenyc/physics";
import type { Route } from "./+types/og";
import { build_snapshot, get_snapshot, put_snapshot } from "../lib/snapshot";

const CACHE_MAX_AGE_S = 300;

function escape_html(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export async function loader({ context }: Route.LoaderArgs) {
  const kv = context.cloudflare.env.WEATHER;
  let snap = await get_snapshot(kv);
  if (!snap) {
    snap = build_snapshot();
    context.cloudflare.ctx.waitUntil(put_snapshot(kv, snap));
  }
  const next =
    snap.next_event_index >= 0
      ? snap.all_this_year[snap.next_event_index]
      : null;

  const sub_label = next
    ? next.amnh_label === "half"
      ? "Half Sun on the Grid"
      : "Full Sun on the Grid"
    : `Grid bearing ${AMNH_AZIMUTH_DEG.toFixed(1)}°`;
  const date_line = next
    ? `${next.date_long} · ${next.time_local}`
    : "When the sun threads Manhattan";

  // Load full font weights, not subsets. The earlier subsetted version
  // was missing glyphs that appear in dynamic strings (live weekday,
  // ampersand, lowercase 'c' in some positions) and rendered tofu
  // boxes. Full fonts add ~150 KB to the render-time fetch but only
  // pay once per 5-minute cache window.
  const [crimson_700, inter_500, inter_700] = await Promise.all([
    loadGoogleFont({ family: "Crimson Pro", weight: 700 }),
    loadGoogleFont({ family: "Inter", weight: 500 }),
    loadGoogleFont({ family: "Inter", weight: 700 }),
  ]);

  // Editorial composition: kicker → headline → meta → source.
  // No sunset gradient; just a thin warm rule at the bottom suggesting
  // horizon, in the same restrained palette as the site.
  //
  // Headline tracking: -5px letter-spacing at 150px font-size pulls
  // the type tighter so the right edge of the final "e" reaches the
  // same gutter the divider line does. Without it, Crimson Pro's
  // generous right side-bearing on "e" leaves a visible gap on the
  // right while the "M" tucks tight to the left margin.
  const html =
    `<div style="width:1200px;height:630px;display:flex;flex-direction:column;justify-content:space-between;padding:76px 80px;background:#0a0a0c;color:#ece6d6;font-family:'Inter',sans-serif;">` +
    `<div style="display:flex;flex-direction:column;">` +
    `<div style="font-size:150px;font-weight:700;line-height:0.92;letter-spacing:-5px;display:flex;font-family:'Crimson Pro',serif;color:#ece6d6;">Manhattanhenge</div>` +
    `<div style="display:flex;flex-direction:column;margin-top:28px;">` +
    `<div style="font-size:40px;font-weight:500;color:#fff5d0;display:flex;font-family:'Inter',sans-serif;">${escape_html(sub_label)}</div>` +
    `<div style="font-size:28px;opacity:0.7;margin-top:6px;display:flex;font-family:'Inter',sans-serif;font-weight:500;">${escape_html(date_line)}</div>` +
    `</div>` +
    `</div>` +
    // Satori doesn't decode HTML entities — use the literal & character.
    `<div style="display:flex;justify-content:space-between;align-items:flex-end;border-top:1px solid rgba(255,255,255,0.08);padding-top:20px;font-size:19px;"><span style="color:rgba(236,230,214,0.5);">When the street grid meets the setting sun</span><span style="font-weight:700;letter-spacing:1px;color:#f4b942;">henge.nyc</span></div>` +
    `</div>`;

  const stream_response = new ImageResponse(html, {
    width: 1200,
    height: 630,
    format: "png",
    fonts: [
      { name: "Crimson Pro", data: crimson_700, weight: 700, style: "normal" },
      { name: "Inter", data: inter_500, weight: 500, style: "normal" },
      { name: "Inter", data: inter_700, weight: 700, style: "normal" },
    ],
  });
  const buffer = await stream_response.arrayBuffer();

  return new Response(buffer, {
    headers: {
      "content-type": "image/png",
      "cache-control": `public, max-age=${CACHE_MAX_AGE_S}, s-maxage=${CACHE_MAX_AGE_S}`,
    },
  });
}
