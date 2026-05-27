import type { ReactNode } from "react";
import { cn } from "../cn";

// Small pill — countdowns, status tags. Accent-tinted, always paired
// with the thing it qualifies. Don't use as a standalone label.

export type badge_tone = "accent" | "muted";

export interface badge_props {
  readonly children: ReactNode;
  readonly tone?: badge_tone;
  readonly className?: string;
}

export function Badge({
  children,
  tone = "accent",
  className,
}: badge_props) {
  return (
    <span
      className={cn(
        "inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider",
        tone === "accent"
          ? "border border-amber-400/30 bg-amber-400/10 text-amber-300"
          : "border border-stone-700 bg-stone-900 text-stone-400",
        className,
      )}
    >
      {children}
    </span>
  );
}
