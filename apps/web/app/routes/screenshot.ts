// /screenshot — capture a PNG of any henge.nyc path using Cloudflare
// Browser Rendering. Same-origin only (no general-purpose screenshot
// service). Used by scripts/review.sh in the deploy loop so Claude
// has eyes on the live site after every change.
//
// Auth: ADMIN_KEY shared secret.
// Set with `wrangler secret put ADMIN_KEY`; `scripts/review.sh` reads
// it from env. Without the secret, the endpoint refuses 401 — there
// is no public access. Browser Rendering bills per browser-hour, so
// an unauthenticated endpoint would let anyone run up a bill.
//
// Query params:
//   ?key=<secret>       required ADMIN_KEY (or via x-admin-key header)
//   ?path=/health       which path to capture (default: /)
//   ?w=1440 &h=900      viewport size (defaults: desktop 1440x900)
//   ?full=1             fullPage screenshot (default: just the viewport)

import puppeteer, { type BrowserWorker } from "@cloudflare/puppeteer";
import type { Route } from "./+types/screenshot";

const ORIGIN = "https://henge.nyc";
const MAX_DIM = 4000;

export async function loader({ request, context }: Route.LoaderArgs) {
  const url = new URL(request.url);

  // Auth gate. ADMIN_KEY is a Wrangler secret (not declared in
  // wrangler.jsonc), so the generated Env type doesn't see it.
  const env = context.cloudflare.env as Env & { ADMIN_KEY?: string };
  const expected = env.ADMIN_KEY ?? "";
  if (!expected) {
    return new Response("ADMIN_KEY secret not configured", { status: 503 });
  }
  const provided =
    url.searchParams.get("key") ?? request.headers.get("x-admin-key") ?? "";
  if (provided.length === 0 || provided !== expected) {
    return new Response("unauthorized", { status: 401 });
  }

  const path = url.searchParams.get("path") ?? "/";
  const w = clamp_dim(url.searchParams.get("w"), 1440);
  const h = clamp_dim(url.searchParams.get("h"), 900);
  const full_page = url.searchParams.get("full") === "1";

  // Guard against open-proxy abuse: only screenshot our own paths.
  if (!path.startsWith("/")) {
    return new Response("path must start with /", { status: 400 });
  }

  const target = `${ORIGIN}${path}`;
  const browser_binding = context.cloudflare.env.BROWSER as unknown as BrowserWorker;
  const browser = await puppeteer.launch(browser_binding);
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: w, height: h, deviceScaleFactor: 2 });
    await page.goto(target, { waitUntil: "networkidle0", timeout: 20_000 });
    // networkidle0 fires when the page itself is quiet, but a
    // client-side map (Leaflet tile pipeline on /survey) often
    // starts a second wave of XHRs *after* networkidle. Give it
    // a settle window so map-bearing screenshots aren't a coin
    // flip. 1500 ms covers the observed Esri tile fetch tail
    // without ballooning the screenshot cost.
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const png = await page.screenshot({ type: "png", fullPage: full_page });
    return new Response(png as unknown as BodyInit, {
      headers: {
        "content-type": "image/png",
        "cache-control": "no-store",
        "x-screenshot-target": target,
        "x-screenshot-viewport": `${w}x${h}`,
      },
    });
  } finally {
    await browser.close();
  }
}

function clamp_dim(raw: string | null, fallback: number): number {
  if (raw === null) return fallback;
  const n = parseInt(raw, 10);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(n, MAX_DIM);
}
