// Design tokens. Single source of truth for colors used inside SVG (where
// Tailwind utility classes don't reach) and for any cross-component
// consistency. Tailwind utilities are still the day-to-day vocabulary for
// HTML/layout; this module covers the SVG-inline-attribute gap.
//
// Convention: rgba()-style with explicit alpha so callers don't have to
// guess opacity. Avoid hex; the dimmed greys would be noise as hex.

export const colors = {
  // Editorial accent — used sparingly. One color. The whole rule.
  accent: "rgb(244 185 66)",
  accent_strong: "rgb(244 185 66 / 0.9)",
  accent_mid: "rgb(244 185 66 / 0.55)",
  accent_soft: "rgb(244 185 66 / 0.18)",

  // Data ink — the bright stuff on the chart, the headlines on the page.
  ink: "rgb(236 230 214)",
  ink_strong: "rgb(255 255 255 / 0.85)",
  ink_mid: "rgb(255 255 255 / 0.55)",
  ink_dim: "rgb(255 255 255 / 0.3)",

  // Chrome — axes, baselines, the structural lines that shouldn't fight
  // the data for attention.
  chrome: "rgb(255 255 255 / 0.12)",
  chrome_dim: "rgb(255 255 255 / 0.07)",

  // Page surfaces — kept here for cross-reference; Tailwind classes
  // (bg-stone-950 etc) are the active mechanism.
  bg: "rgb(10 10 12)",
  // A near-bg fill used to outline data marks so they read against
  // both light and dark imagery. Slightly less saturated than `bg`
  // so the outline-on-tile contrast doesn't pop unnaturally.
  bg_strong: "rgb(10 10 12 / 0.9)",
  // Inline data labels next to chart markers — slightly brighter than
  // ink_strong so they hold their weight at small sizes.
  ink_label: "rgb(231 229 228)",
} as const;

// Line weights. Hairlines for chrome, weight for data.
export const stroke = {
  hairline: 1,
  data: 2,
  emphasis: 2.5,
} as const;

// Type scale (in px) for SVG text. Tailwind handles HTML text.
export const text_size = {
  micro: 10,
  caption: 11,
  label: 12,
} as const;
