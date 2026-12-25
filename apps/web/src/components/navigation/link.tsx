"use client";

// eslint-disable-next-line no-restricted-imports -- the one place that wraps it
import NextLink from "next/link";
import type { ComponentProps } from "react";
import { withNewDesign } from "@/lib/new-design-url";
import { useNewDesignUrl } from "./new-design-context";

/** `next/link` that keeps `/new` in the address while the new design is open by its address. */
export default function Link({ href, ...props }: ComponentProps<typeof NextLink>) {
  const newDesign = useNewDesignUrl();
  return <NextLink href={newDesign && typeof href === "string" ? withNewDesign(href) : href} {...props} />;
}
