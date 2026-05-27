# CLAUDE.md

Operating doctrine for coding agents working in this repo. The README is for humans; this file is for you.

## What this project is

An interactive, data-driven explainer of Manhattanhenge: the alignment of the sun with Manhattan's east–west streets, twice a year. Single page, one story, real ephemeris.

The site is at `henge.nyc`. The source of truth for what the site does is the live deploy + the README.

## The bar

Every artifact must read as a finished product, on every viewport, on every commit. No "stage N" eyebrows, no "being rebuilt" copy, no placeholder language in shipped pages. If a feature isn't ready, hide it or don't deploy it.

No implementation chatter on the page. Cron triggers, KV reads, snapshot schemas, "client-local" — these belong in source comments and the README, not in figure captions or `<Source>` lines. Every word on the page must serve the reader, not document the build.

## Stack (what's actually here — do not add to this list without reason)

- React Router v7 (framework mode) + `@cloudflare/vite-plugin` + Workers Static Assets
- Wrangler v4, `compatibility_date ≥ 2025-09-01`, `compatibility_flags: ["nodejs_compat"]` (required by `@cloudflare/puppeteer`)
- Vite (current major) — default Rollup; do not opt into Rolldown
- Tailwind 4 (`@tailwindcss/vite`) + the in-house `@hengenyc/ui` library — no shadcn, no inline `style="…"` overrides, no bespoke CSS systems
- D3 (`d3-scale`, `d3-shape`) where the geometry needs it; the data viz is otherwise hand-tuned SVG composed inside `@hengenyc/ui`
- Vitest in `packages/physics` and `packages/ui`
- `workers-og` for the OG card, `@cloudflare/puppeteer` for the `/screenshot` review endpoint
- `astronomy-engine` pinned to an exact version (no `^`)

## Repo shape

```
packages/physics/   pure-TS sun + moon ephemeris + henge solver (Vitest)
packages/ui/        @hengenyc/ui — editorial + chart component library
apps/web/           RR v7 + Vite + Workers Static Assets — composes the libs
scripts/            deploy.sh (the loop), smoke.sh, review.sh, check_*.ts, the Python cross-check
```

## The engine is the load-bearing asset

`packages/physics/`. Pure functions of `(observer, datetime)`. Sun + moon only.

- `snake_case` across TypeScript + JSON, so cross-validation against the Python reference is a string compare.
- UTC ISO 8601 with `Z` in storage. Convert via `Intl` + IANA tz at display. Never hardcode `+4`/`-5` offsets or DST dates.
- Bennett/Saemundsson refraction at standard atmosphere. AMNH convention for the Manhattanhenge solve: az 299.1°, sun's center at apparent altitude 0.5°, semi-diameter 16′, observer at 5th Avenue and 42nd Street.
- Compare *geometric* altitude when cross-checking against other ephemeris libraries — apparent altitudes diverge below the horizon because refraction models differ; that's a model choice, not engine drift.

## Five gates, all in `scripts/deploy.sh`

1. **AMNH 2026 cross-check** — independently derived alignment times must agree with the published 2026 dates to ≤ 1 minute. The engine derives times from the published constants; the cross-check confirms no real-world drift.
2. **Python cross-check** (`npm run check:python`) — dumps the TS engine's geometric altitude + azimuth at canonical instants and asserts agreement with Skyfield (JPL DE440) within 0.02°. The physical ground truth.
3. **Scrubber invariant** (`packages/physics/test/scrubber_invariant.test.ts`) — anything that produces "sun bearing per day" data for display must, on each published henge date, return a bearing within 0.4° of the grid.
4. **Snapshot invariants** (`scripts/check_snapshot_invariants.ts`) — every cross-field relationship in the KV snapshot the page reads. Catches the class of bug where two display claims derived from the same data silently disagree.
5. **Closed-loop page-state checks** (`scripts/check_page_state.ts`, run **against prod after deploy**) — curls `/` and `/?day=N`, parses the embedded `<script id="page-state">` JSON, and asserts the URL-driven view-model directly.

Gates 3 and 4 exist because a real bug once shipped: a chart stored az at *geometric* sunset (alt ≈ 0°) instead of at the published horizon (alt = 0.5°), and the hero on the same page contradicted the chart by half a degree. Both came from the same snapshot. Every separate code path that derives sun position for display now gets its own invariant against the canonical dates. Add invariants liberally — a self-consistency check no one contradicts is worth more than a feature.

## Closed-loop validation, not screenshot-fragile

When you add user-visible state, drive it via URL query params and surface the derived view-model in the always-on `<script id="page-state">` JSON block. Then "this state renders correctly" is `curl ?param=… → parse JSON → assert`, not a Playwright run. The visual screenshot and the JSON share one code path; they cannot disagree. The hill-climbing loop is: edit → curl → assert → screenshot → iterate.

## First principles

When a number disagrees with physical reality — a photo, a published time, common sense — the number is wrong, not the world. Articulate the underlying physics. Cross-check against external evidence, not just more code.

## Design doctrine

`packages/ui` (`@hengenyc/ui`) is a standalone component library, written to extract cleanly. No app-specific copy, no hardcoded labels, no business logic in primitives. Henge-specific composition lives in `apps/web/app/components/`.

- **Direct annotation, not legends.** Label data in place. No off-chart legend boxes.
- **Hairlines for chrome, weight for data.** 1px for axes and reference lines; 2–3px for data.
- **One accent color, used sparingly.** Grayscale dominates. The accent (amber) draws the eye to one thing per scene.
- **Type hierarchy via scale + weight + color** — not family. One sans for body, one serif for the hero; distinct steps between Eyebrow / Hed / Dek / Body / MetadataLine.
- **Sources are mandatory.** Every figure gets a `<Source>` line; every quantitative claim is attributable.
- **Tokens only inside components.** Hex codes and rgba literals live in `packages/ui/src/tokens.ts`. SVG inline `fill`/`stroke` reference the tokens module. Tailwind utilities are fine in HTML.
- **Refactor before adding.** When a layout/type/chart pattern appears in a third place, it becomes a primitive in `@hengenyc/ui`. Two is coincidence; three is a library.
- **Compose primitives, don't reinvent.** App-level components are mostly composition. If you reach for raw `<svg>` that another primitive already encodes, extend the primitive instead.

Code conventions: `snake_case` for props and types (`eyebrow_props`, `chart_margin`); PascalCase for component names. Explicit `readonly` props. SSR-first — no `useEffect` for visual output. Charts render identically server- and client-side.

## Subtractive Cloudflare

Every primitive earns its place. The defaults answer is *no*. What's wired up: SSR Worker, Workers Static Assets, KV (the hourly snapshot), Cron Triggers, Browser Rendering (the `/screenshot` review endpoint), Observability/Logs (cron tick events + `/health`). Deliberately out: Durable Objects, D1, Containers, Workflows, Hyperdrive, Smart Placement, Vectorize.

## Deploy loop

The workflow `.github/workflows/ci.yml` is the loop. Open a PR; the `gates` job runs (tests, Python cross-check, snapshot invariants, typecheck, build). Merge to main; the `deploy` job builds with the live SHA baked in, deploys via wrangler, forces a fresh snapshot, waits for edge propagation, smokes prod with a SHA assertion, runs the closed-loop page-state checks, and uploads four-viewport screenshots as artifacts.

`scripts/deploy.sh` is the local break-glass: same sequence, runnable from a session when GitHub Actions is unavailable. The two paths must stay in lockstep — when one changes, change the other.

**Done means verified live.** Not "local is green." Not "wrangler said deployed." Done is: the deploy workflow turned green, including the closed-loop page-state checks that curl prod and assert the served SHA matches the merge commit.

Every page exposes the build SHA in the DOM (`data-build-sha` on the footer link). `/health` returns `{ sha, deployed_at, next_event_iso, … }`. If a change is hard to verify in prod, the change includes its own verification surface. Observability is part of the work.

The Python cross-check needs `uv` and downloads the JPL DE440 kernel into `.skyfield-cache/` on first run (cached in CI).

## Visual review

Structural checks prove the page exists. They do not prove it's good. After every deploy that changes anything user-visible, capture screenshots of prod at every viewport and read them.

| Viewport | Width × Height | What it catches |
|---|---|---|
| mobile  | 390 × 844   | Type wrap, single-column reflow, tap targets |
| tablet  | 768 × 1024  | Mid-range layout, where breakouts kick in |
| desktop | 1440 × 900  | The typical laptop reader |
| wide    | 1680 × 1000 | Wide-viewport label collisions, max-width stretching, breakout figure aspect |

`scripts/review.sh / all` writes PNGs to `/tmp/henge-review/`. Read each one. For every visible element, ask: clipping? overlaps? orphan words? Weight deliberate? Accent for signal, not decoration? Vertical rhythm consistent? Any number that appears in two places — do they agree?

Internal contradictions are the failure mode that hurts most. Any quantitative claim that appears twice MUST agree. Read every number on the page and ask "what other claim should agree with this?" Then verify.

Review is not done when the page renders. It's done when each visible element survives a designer's eye. "It rendered" is necessary but trivial. "It's publication quality" is the bar.

## Update this file when you discover something worth not re-learning

Running list of traps a future contributor would otherwise re-discover:

- **`nodejs_compat` is required for `@cloudflare/puppeteer`** — silent prod 500 without it.
- **`workers-og` + RR v7 loader**: do not return `new ImageResponse(...)` directly from a loader — its internal async stream is terminated before flushing, and the client gets a 200 with empty body. `await stream_response.arrayBuffer()` and return a fresh `new Response(buffer, …)`. See `apps/web/app/routes/og.tsx`.
- **Satori strictness**: every `<div>` with more than one child needs `display: flex` (whitespace between tags counts as a text-node child). Single-line-per-tag HTML or `display: flex` everywhere.
- **Satori doesn't decode HTML entities.** `&amp;` renders as the literal string. Use the actual unicode character.
- **`loadGoogleFont` `text` subset is fragile** for dynamic content; any glyph not in the predicted set renders as a tofu box. Use full fonts unless you can prove the subset is complete.
- **OG card right gap**: workers-og + Satori produced a ~36 px transparent strip on the right when the root used `width:100%`. Explicit `width:1200px;height:630px` on the outermost div fills the frame.
- **Mobile browser chrome paints `theme-color`.** Without `<meta name="theme-color">`, iOS Safari shows white address-bar / status-bar / overscroll against a dark page. Pair with `apple-mobile-web-app-status-bar-style="black-translucent"`, `viewport-fit=cover`, and an explicit `background-color` on `html` so rubber-band overscroll matches the page bg. The hex must stay in sync with whatever Tailwind utility actually paints the page.
- **ai2html for SVG text.** A chart's `<text>` labels shrink linearly with the SVG container — a `fontSize="10"` label that's 14px on desktop becomes 4px on a 360-wide phone. Move every textual label out of the SVG into a real-DOM overlay (`<div className="absolute inset-0 pointer-events-none">` sibling), positioned by % of the viewBox. Fixed CSS px, legible at every breakpoint. See `apps/web/app/components/sunset-map.tsx`.
- **Headless Chrome screenshots disagree with real iOS Safari for font-dependent layout.** Local `chrome --headless --screenshot` doesn't reliably load Google webfonts and falls back to platform serifs with different metrics, producing phantom horizontal overflow that real devices never reproduce. Trust the deploy-loop `/screenshot` endpoint (Cloudflare Browser Rendering, real font loading) as the ground truth; local headless is a quick sanity check.
- **Manual eyes-on-imagery survey beats public street datasets for canyon sightlines.** NYC CSCL traces full administrative centerlines including terminal segments (slip ramps, bulkhead tie-ins) that bend off-axis from the visible canyon — ~0.1° digitization noise vs. the actual sightline. A 4-corner survey on building edges in satellite imagery (verified across Google + Esri via the `/survey` route) hits the published 299.1° at σ = 0.019°. Survey is canonical.

## Working agreements

- Don't write aspirational planning docs. If it isn't shipping this PR, it doesn't get a section in a doc.
- Don't create `*.md` or README files unless asked.
- Tests are gates. The cross-check and snapshot invariants must stay green to land.
- Build-in-public: every commit message is the public story.
