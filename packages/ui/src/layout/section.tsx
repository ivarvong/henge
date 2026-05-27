import type { ReactNode } from "react";
import { cn } from "../cn";

// Vertical rhythm between sections inside an Article. The mt-* spacing
// is one of two values throughout the site — pick a tighter one for a
// closely related follow-up section.

export interface section_props {
  readonly children: ReactNode;
  readonly className?: string;
  readonly gap?: "default" | "tight";
}

export function Section({
  children,
  className,
  gap = "default",
}: section_props) {
  return (
    <section
      className={cn(gap === "tight" ? "mt-10" : "mt-16", className)}
    >
      {children}
    </section>
  );
}
