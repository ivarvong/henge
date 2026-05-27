import type { ReactNode } from "react";
import { cn } from "../cn";

// Editorial pullquote — a moment of voice in the middle of an explainer.
// Hairlines above and below, generous breathing room, italic for the
// quote text, small-caps attribution. Use sparingly: one per piece.

export interface pullquote_props {
  readonly children: ReactNode;
  readonly attribution: ReactNode;
  readonly className?: string;
}

export function Pullquote({
  children,
  attribution,
  className,
}: pullquote_props) {
  return (
    <figure
      className={cn(
        "my-16 border-t border-b border-stone-800 py-10",
        className,
      )}
    >
      <blockquote>
        <p className="text-center text-2xl font-light italic leading-snug text-stone-100 sm:text-[28px]">
          &ldquo;{children}&rdquo;
        </p>
      </blockquote>
      <figcaption className="mt-5 text-center text-[11px] uppercase tracking-[0.18em] text-stone-500">
        {attribution}
      </figcaption>
    </figure>
  );
}
