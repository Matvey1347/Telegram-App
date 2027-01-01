import type { ReactNode } from "react";

/** A color marker keeps type names readable in light and dark selectors. */
export function PromoTypeLabel({ name, color }: { name: string; color?: string | null }): ReactNode {
  return <span className="inline-flex min-w-0 items-center gap-1.5">
    {color && <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: color }} />}
    <span className="truncate">{name}</span>
  </span>;
}
