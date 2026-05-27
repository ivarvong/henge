// Minimal classnames join. Filters falsy. Doesn't dedupe — Tailwind 4's
// last-wins behavior handles overrides via order.
export type cn_arg = string | undefined | null | false | 0;

export function cn(...args: ReadonlyArray<cn_arg>): string {
  let out = "";
  for (const a of args) {
    if (!a) continue;
    out = out ? `${out} ${a}` : a;
  }
  return out;
}
