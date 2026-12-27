"use client";

import { FlaskConical, Images, SlidersHorizontal } from "lucide-react";
import { CardMenuAction, CardMenuLink } from "@/components/ui/card-actions-menu";
import { Button, PageHeader } from "@/components/ui/v2/primitives";
import { useOptionalI18n } from "@/providers/i18n-provider";

/** Title, one primary button and everything else under "⋯"; an active filter stays visible. */
export function PurchasesHeader({ title, createLabel, onCreate, onFilters, activeFilter }: {
  title: string;
  createLabel: string;
  onCreate?: () => void;
  onFilters: () => void;
  activeFilter?: { label: string; clear: () => void };
}) {
  const i18n = useOptionalI18n();
  return (
    <div className="mb-4">
      <PageHeader
        title={title}
        action={onCreate ? <Button onClick={onCreate}>{createLabel}</Button> : null}
        filter={activeFilter}
        menu={{ label: i18n?.t("ads.more") ?? "More", children: <>
          <CardMenuAction label={i18n?.t("common.filters") ?? "Filters"} icon={<SlidersHorizontal size={16} />} onClick={onFilters} />
          <CardMenuLink label={i18n?.t("ads.section_hypotheses") ?? "Hypotheses"} href="/ad-campaigns?section=hypotheses" icon={<FlaskConical size={16} />} />
          <CardMenuLink label={i18n?.t("ads.section_promo") ?? "Promo"} href="/ad-campaigns?section=promo" icon={<Images size={16} />} />
        </> }}
      />
    </div>
  );
}
