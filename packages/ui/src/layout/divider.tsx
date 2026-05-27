import { cn } from "../cn";

// Hairline rule between sections. Doctrine: hairlines for chrome.

export interface divider_props {
  readonly className?: string;
}

export function Divider({ className }: divider_props) {
  return <hr className={cn("my-12 border-t border-stone-900", className)} />;
}
