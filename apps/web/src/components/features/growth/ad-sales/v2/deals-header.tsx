"use client";

import { Plus } from "lucide-react";
import { Button, PageHeader } from "@/components/ui/v2/primitives";
import { useOptionalI18n } from "@/providers/i18n-provider";

/** The deal list has its own "Sold an ad" button, so only the other tabs pass `onCreate`: one main button per page. */
export function DealsHeader({ onCreate }: { onCreate?: () => void }) {
  const ru = useOptionalI18n()?.locale === "ru";
  return <div className="mb-4">
    <PageHeader title={ru ? "Сделки" : "Deals"} action={onCreate && <Button onClick={onCreate}>
      <Plus size={18} aria-hidden="true" />{ru ? "Продал рекламу" : "Sold an ad"}
    </Button>} />
  </div>;
}
