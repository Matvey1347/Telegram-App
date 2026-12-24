"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import type { AppDesign } from "@/lib/appearance";

/**
 * The server puts the tab, home-screen and installed-app icons of one design into the head.
 * After a switch without a reload the head is asked for again, so an app installed now gets the right icon.
 */
export function useDesignIcons(design: AppDesign) {
  const router = useRouter();
  useEffect(() => {
    const manifest = document.head.querySelector('link[rel="manifest"]')?.getAttribute("href");
    if (manifest && manifest.startsWith("/new.") !== (design === "v2")) router.refresh();
  }, [design, router]);
}
