// One source of truth for the favicon design — used both as the
// static /favicon.svg asset and as the source for raster
// /favicon.png + /apple-touch-icon.png routes (rendered via
// @resvg/resvg-wasm at request time, cached at the edge).

export const FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
  <rect width="32" height="32" rx="6" fill="#0a0a0c"/>
  <circle cx="16" cy="16" r="12" fill="#f4b942" fill-opacity="0.18"/>
  <circle cx="16" cy="16" r="9" fill="#f4b942" fill-opacity="0.32"/>
  <circle cx="16" cy="16" r="6.5" fill="#fff2b8"/>
</svg>`;
