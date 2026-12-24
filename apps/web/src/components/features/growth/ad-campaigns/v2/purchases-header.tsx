"use client";

import { FlaskConical, Images, Rows3, SlidersHorizontal, Table2 } from "lucide-react";
import type { ReactNode } from "react";
import { CardMenuAction, CardMenuLink } from "@/components/ui/card-actions-menu";
import { Button, PageHeader } from "@/components/ui/v2/primitives";
import { useOptionalI18n } from "@/providers/i18n-provider";

export type PurchasesView = "rows" | "table";
export const PURCHASES_VIEWS: readonly PurchasesView[] = ["rows", "table"];

/** Title, one primary button and everything else under "⋯"; an active filter stays visible. */
export function PurchasesHeader({ title, createLabel, onCreate, view, onToggleView, onFilters, activeFilter, extra }: {
  title: string;
  createLabel: string;
  onCreate?: () => void;
  view: PurchasesView;
  onToggleView: () => void;
  onFilters: () => void;
  activeFilter?: { label: string; clear: () => void };
  extra?: ReactNode;
}) {
  const i18n = useOptionalI18n();
  return (
    <div className="mb-4">
      <PageHeader
        title={title}
        action={<>{extra}{onCreate ? <Button onClick={onCreate}>{createLabel}</Button> : null}</>}
        filter={activeFilter}
        menu={{ label: i18n?.t("ads.more") ?? "More", children: <>
          <CardMenuAction
            label={view === "rows" ? i18n?.t("ads.table_view") ?? "Table view" : i18n?.t("ads.rows_view") ?? "Row view"}
            icon={view === "rows" ? <Table2 size={16} /> : <Rows3 size={16} />}
            onClick={onToggleView}
          />
          <CardMenuAction label={i18n?.t("common.filters") ?? "Filters"} icon={<SlidersHorizontal size={16} />} onClick={onFilters} />
          <CardMenuLink label={i18n?.t("ads.section_hypotheses") ?? "Hypotheses"} href="/ad-campaigns?section=hypotheses" icon={<FlaskConical size={16} />} />
          <CardMenuLink label={i18n?.t("ads.section_promo") ?? "Promo"} href="/ad-campaigns?section=promo" icon={<Images size={16} />} />
        </> }}
      />
    </div>
  );
}
