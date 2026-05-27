import type { ReactNode } from "react";
import { cn } from "../cn";

// Inline emphasis — the moment in a sentence the eye should land on.
// Use sparingly; if everything is highlighted, nothing is.

export type highlight_tone = "ink" | "accent";

export interface highlight_props {
  readonly tone?: highlight_tone;
  readonly children: ReactNode;
  readonly className?: string;
}

export function Highlight({
  tone = "ink",
  children,
  className,
}: highlight_props) {
  return (
    <strong
      className={cn(
        "font-semibold",
        tone === "accent" ? "text-amber-300" : "text-stone-100",
        className,
      )}
    >
      {children}
    </strong>
  );
}
