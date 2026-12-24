"use client";

// eslint-disable-next-line no-restricted-imports -- the one place that wraps it
import { usePathname } from "next/navigation";
import { withoutNewDesign } from "@/lib/new-design-url";

/**
 * The current page without `/new`. Use it instead of `usePathname`: the server renders
 * `/new/finance` as `/finance`, while the browser address keeps the prefix.
 */
export function useAppPathname() {
  const pathname = usePathname();
  return pathname && withoutNewDesign(pathname);
}
