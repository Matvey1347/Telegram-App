"use client";

import { useSyncExternalStore } from "react";
import { SYSTEM_BRAND, systemBrandForHost } from "@/lib/app-brand";
import { useAppearance } from "@/providers/appearance-provider";

export function SystemBrandLogo({ compact = false }: { compact?: boolean }) {
  const { appearance } = useAppearance();
  const classicLogo = useSyncExternalStore(
    () => () => undefined,
    () => systemBrandForHost(window.location.hostname).logo,
    () => SYSTEM_BRAND.productionLogo,
  );

  const logo = appearance.design === "v2" ? SYSTEM_BRAND.v2Mark : classicLogo;

  return (
    <span className="flex min-w-0 items-center gap-2">
      <img
        src={logo}
        alt=""
        className={compact ? "h-8 w-8 object-contain" : "h-10 w-10 object-contain"}
      />
      <span className={compact ? "text-sm font-semibold" : "text-base font-semibold"}>
        {SYSTEM_BRAND.name}
      </span>
    </span>
  );
}
