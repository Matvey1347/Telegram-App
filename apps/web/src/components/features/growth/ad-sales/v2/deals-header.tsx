"use client";

import { PageHeader } from "@/components/ui/v2/primitives";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { SellAction } from "./sell-action";

/** The v2 title row holds the page's one main button on every tab and at every width; the list under it has none. */
export function DealsHeader({ onCreate }: { onCreate: () => void }) {
  const ru = useOptionalI18n()?.locale === "ru";
  return <div className="mb-4">
    <PageHeader title={ru ? "Сделки" : "Deals"} action={<SellAction onClick={onCreate} />} />
  </div>;
}
