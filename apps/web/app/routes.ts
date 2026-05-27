import { type RouteConfig, index, route } from "@react-router/dev/routes";

export default [
  index("routes/home.tsx"),
  route("health", "routes/health.ts"),
  route("screenshot", "routes/screenshot.ts"),
  // Served at /og.png — RR config routing doesn't need the filename to
  // match the URL; the route path here is what counts.
  route("og.png", "routes/og.tsx"),
  // Survey verification map. Discovery-mode tool to confirm
  // 4-corner pins land on real building edges before they
  // become canonical bearings. See feedback_discovery_vs_science.
  route("survey", "routes/survey.tsx"),
  // Raster favicons rendered from FAVICON_SVG via @resvg/resvg-wasm.
  // One route file serves both; size is inferred from the path
  // (apple-touch-icon = 180px, favicon = 32px).
  route("favicon.png", "routes/favicon-png.tsx", { id: "favicon-png" }),
  route("apple-touch-icon.png", "routes/favicon-png.tsx", { id: "apple-touch-icon" }),
] satisfies RouteConfig;
