"use client";

import { AddButton } from "@/components/ui/v2/primitives";
import { useOptionalI18n } from "@/providers/i18n-provider";

/** The main button of the deals page in v2; it stands beside the title, not in the list under it. */
export function SellAction({ onClick }: { onClick: () => void }) {
  const ru = useOptionalI18n()?.locale === "ru";
  return <AddButton label={ru ? "Продал рекламу" : "Sold an ad"} onClick={onClick} />;
}
