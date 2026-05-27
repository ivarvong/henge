# henge.nyc

**An interactive, data-driven explainer of Manhattanhenge — the physics of why the sun lines up with Manhattan's grid twice a year, made playable.**

→ **[henge.nyc](https://henge.nyc)**

Twice a year the setting sun aligns with Manhattan's east–west streets and the whole island becomes a sundial. This is the explainer: a from-scratch astronomical engine computes the alignment moments, an interactive map lets you scrub the sun's bearing across the year, and the prose walks through the geometry that makes the dates fall where they do — then quietly generalizes to other cities' grids.

Every alignment time on the page is derived, not looked up. The engine agrees with the American Museum of Natural History's published 2026 dates to within a minute — the methodology and per-date residuals are laid out on the page itself, and [`/survey`](https://henge.nyc/survey) shows how the grid bearing was measured.

→ **See it live: [henge.nyc](https://henge.nyc)**

---

## What's worth a look

- **A real ephemeris, not a lookup table.** `packages/physics` is a pure-TypeScript sun + moon model that solves for the henge moments from first principles — bearing, altitude, refraction — and is cross-checked against an independent Python implementation to sub-arcsecond agreement.
- **Verifiable by design.** Every displayed number is reproducible from the engine, every deploy proves itself against production, and five gates stand between a change and the live site. See [Verification](#verification-the-thing-im-proudest-of).
- **An editorial design system.** `packages/ui` is a small, opinionated component library for data-driven explainer pages — direct annotation over legends, hairlines for chrome and weight for data, one accent color used sparingly. It renders identically server- and client-side.
- **A deliberately small edge footprint.** The site runs entirely on Cloudflare Workers. Each platform primitive in use earns its place in one sentence; most of the platform is deliberately left out. See [Architecture](#architecture).

## The engine

`packages/physics` — pure functions of `(observer, datetime)`. Sun and moon only.

- Backed by [`astronomy-engine`](https://github.com/cosinekitty/astronomy) (Don Cross, MIT) — a VSOP87 + ELP2000-82B implementation accurate to sub-arcminute against JPL HORIZONS. Pinned to an exact version: the library is mature and releases rarely, so an upstream change should be a deliberate decision, never a silent `npm install`.
- Bennett/Saemundsson atmospheric refraction at a fixed standard atmosphere — a deliberate, defensible choice, not live-weather inputs.
- The Manhattanhenge convention it solves to: grid azimuth 299.1°, sun's center at apparent altitude 0.5° ("Half Sun"), 16′ semi-diameter, observer at 5th Avenue and 42nd Street. The grid bearing itself was measured from satellite imagery of the five canonical canyons (σ = 0.019°), not assumed.
- `snake_case` across TypeScript and JSON, so cross-validation against the Python reference is a string compare. All datetimes are stored as UTC ISO 8601 with `Z` and converted to New York time at display via `Intl` + IANA tz — never a hardcoded offset.

## Architecture

A monorepo of three workspaces plus the scripts that drive the build:

```
packages/physics/   sun + moon ephemeris + henge solver (Vitest)
packages/ui/        @hengenyc/ui — editorial + chart component library
apps/web/           React Router v7 + Vite + Cloudflare Workers
scripts/            the deploy loop, smoke + page-state checks, Python cross-check
```

**The request path never runs the engine.** An hourly scheduled task computes a full snapshot — every alignment event of the year, today's solar times, the sunset bearing for each day — and writes it to KV. Page requests read that pre-computed JSON and render it server-side. The expensive astronomy happens once an hour on a cron, not once per visitor.

### Cloudflare primitives, and why each one

The default answer to "should this use another platform feature" is *no*. What's actually wired up:

| Primitive | What it does for the reader |
|---|---|
| **Workers (SSR)** | Renders every page at the edge (React Router v7 in framework mode) |
| **Workers Static Assets** | Serves the client bundle |
| **Workers KV** | Holds the hourly snapshot the request path reads |
| **Cron Triggers** | Hourly: rebuild the snapshot |
| **Browser Rendering** | Powers an authenticated `/screenshot` route used in the design-review loop |
| **Observability / Logs** | Structured per-tick cron logs; `/health` returns 503 on a stale snapshot |

Deliberately **not** used: Durable Objects, D1, Containers, Workflows, Hyperdrive, Smart Placement, Vectorize. The site is read-mostly with a single hourly writer and no per-user state, so none of them would earn their complexity. The honest place a Durable Object *would* belong is a future feature with genuine shared mutable state (e.g. a live, multi-viewer observation feed) — and that feature isn't built, so the primitive isn't either.

## Verification (the thing I'm proudest of)

The site is engineered to make "is this correct, and is *this commit* live" a question with a one-line answer.

**Five gates** run on every deploy:

1. **External cross-check** — independently derived alignment times must agree with the published 2026 reference dates to within a minute.
2. **Physical ground truth** — the engine's geometric altitude/azimuth is dumped at canonical instants and asserted against [Skyfield](https://rhodesmill.org/skyfield/) (JPL DE440) within 0.02° — arcseconds in practice.
3. **Scrubber invariant** — any code path that produces "sun bearing per day" for display must, on each published henge date, return a bearing within 0.4° of the grid.
4. **Snapshot invariants** — every cross-field relationship in the KV snapshot is asserted, so two display claims derived from the same data can never silently disagree.
5. **Closed-loop page-state checks** — after deploy, `/` and `/?day=N` are curled against production, the embedded view-model JSON is parsed, and every URL-driven value is asserted directly.

**Provable deploys.** Every page carries the build SHA in the DOM; [`/health`](https://henge.nyc/health) returns `{ sha, deployed_at, next_event_iso, … }`. The deploy script refuses on a dirty tree, runs the gates, builds with the live SHA baked in, deploys, waits for propagation, then smoke-tests production and asserts the served SHA matches the commit. "Deployed" isn't done; "the SHA I just built is answering at the edge" is done.

**Closed-loop, not screenshot-fragile.** Display state is driven by URL params (`/?day=147`) and the derived view-model is surfaced in an always-on `<script id="page-state">` JSON block. The human-visible page and the test read the same code path, so a `curl … | jq` assertion is equivalent to — and faster than — an end-to-end browser test, and the screenshot and the JSON cannot disagree.

This rigor isn't free-floating: gates 3 and 4 exist because a real bug once shipped where a chart stored the bearing at *geometric* sunset instead of at the published horizon, so the hero and the chart disagreed by half a degree on the same page. Every separate code path that derives sun position for display now gets its own invariant against the canonical dates.

## Design system

`packages/ui` (`@hengenyc/ui`) is a standalone component library, written to extract cleanly. Its editorial rules are baked into the components, not left to discipline:

- **Direct annotation, not legends** — label data in place; the eye never leaves the chart to decode it.
- **Hairlines for chrome, weight for data** — 1px for axes and reference lines, 2–3px for the data.
- **One accent color, used sparingly** — grayscale dominates; amber marks the one thing that matters per scene.
- **Type hierarchy via scale + weight + color**, one family — no serif/sans mixing for novelty.
- **Sources are mandatory** — every figure carries an attribution line.
- **SSR-first** — no `useEffect` for visual output; charts render identically on the server and the client. Color tokens live in one module so SVG and CSS never drift.

## Run it locally

```bash
npm install
npm run dev          # React Router dev server on http://localhost:5173

npm test             # physics engine — the AMNH gate + sanity suite
npm run typecheck    # across all workspaces
npm run check:python # cross-check the TS engine against Skyfield (needs `uv`)
```

The Python cross-check uses [`uv`](https://docs.astral.sh/uv/) and downloads the JPL DE440 kernel (~32 MB) into `.skyfield-cache/` on first run.

## Credits

- Astronomy by [`astronomy-engine`](https://github.com/cosinekitty/astronomy) (Don Cross, MIT).
- Manhattanhenge dates and observing conventions follow the American Museum of Natural History's published values, used here as one external sanity reference — the engine derives its own times and the page owns the residuals honestly.
- Built by [Ivar Vong](https://ivarvong.com).

## License

[MIT](./LICENSE)
