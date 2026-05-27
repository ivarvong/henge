// @hengenyc/ui — small, opinionated component library for editorial,
// data-driven explainer pages. Designed to extract cleanly when the
// project goes open-source.
//
// Design doctrine (encoded in the components themselves):
//   - direct annotation, not legends
//   - hairlines for chrome, weight for data
//   - one accent color, used sparingly
//   - type hierarchy via scale + weight + color, not family
//   - sources mandatory beneath every figure
//   - tokens only — no hand-typed colors inside components (see ./tokens)

export * from "./typography";
export * from "./layout";
export * from "./chart";
export * from "./view";
export { cn } from "./cn";
export { colors, stroke, text_size } from "./tokens";
