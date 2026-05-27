// /favicon.png + /apple-touch-icon.png — raster favicons rendered
// from the canonical FAVICON_SVG via @resvg/resvg-wasm at request
// time. Some clients (Apple Mail / iMessage link previews, Google
// search results) prefer raster favicons over SVG; this serves both.
//
// One route handles both endpoints — the path determines the size.
// Cached aggressively at the edge (24h) since the favicon design
// changes rarely.

import { Resvg, initWasm } from "@resvg/resvg-wasm";
// @ts-expect-error — wasm import as URL/module is supported by the
// Cloudflare Vite plugin via `?module` / asset import semantics.
import resvg_wasm from "@resvg/resvg-wasm/index_bg.wasm";
import type { Route } from "./+types/favicon-png";
import { FAVICON_SVG } from "../lib/favicon-svg";

let _initialized = false;
async function ensure_resvg(): Promise<void> {
  if (_initialized) return;
  await initWasm(resvg_wasm as WebAssembly.Module);
  _initialized = true;
}

export async function loader({ request }: Route.LoaderArgs) {
  const url = new URL(request.url);
  // Path → default size, with optional ?size= override.
  const default_size = url.pathname.includes("apple-touch-icon") ? 180 : 32;
  const requested = parseInt(url.searchParams.get("size") ?? "0", 10);
  const size = Number.isFinite(requested) && requested > 0 && requested <= 512
    ? requested
    : default_size;

  await ensure_resvg();
  const resvg = new Resvg(FAVICON_SVG, {
    fitTo: { mode: "width", value: size },
    background: "rgba(0,0,0,0)",
  });
  const png_bytes = resvg.render().asPng();

  return new Response(png_bytes as unknown as BodyInit, {
    headers: {
      "content-type": "image/png",
      "cache-control": "public, max-age=86400, s-maxage=2592000",
    },
  });
}
