"use client";

import { PageHeader } from "@/components/ui/v2/primitives";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { SellAction } from "./sell-action";

/** The title row holds the one main button of the page, on every tab and at every width; the lists have none. */
export function DealsHeader({ onCreate }: { onCreate?: () => void }) {
  const ru = useOptionalI18n()?.locale === "ru";
  return <div className="mb-4">
    <PageHeader title={ru ? "Сделки" : "Deals"} action={onCreate && <SellAction onClick={onCreate} />} />
  </div>;
}
