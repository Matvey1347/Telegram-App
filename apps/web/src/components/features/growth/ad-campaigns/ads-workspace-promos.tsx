"use client";

import { type Promo } from "@/lib/api";
import {
  ErrorState,
  EmptyState,
  LoadingState,
  MasonryGrid,
} from "@/components/ui/primitives";
import { PromoCard } from "@/components/features/growth/ad-campaigns/promo-card";
import type { EffectiveWorkspaceAccess } from "@telegram-system/shared";
import { workspaceCan } from "@/lib/features/workspace/workspace-can";
import { useAppearance } from "@/providers/appearance-provider";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { useUiText } from "@/i18n/ui-text";
import { useQuery } from "@tanstack/react-query";
import { promosApi } from "@/lib/api";
import type { PromoLeadType } from "@/lib/features/growth/marketing-api";
import { useState, type ReactNode } from "react";
import { groupPromos, type PromoGrouping } from "./promo-groups";
import { PromoGroupList } from "./promo-group-list";

function TypeCatalog({ children }: { children: (catalog: PromoLeadType[]) => ReactNode }) {
  const { data } = useQuery({ queryKey: ["promos", "lead-type-catalog"], queryFn: promosApi.leadTypeCatalog });
  return children(data ?? []);
}

/** Columns follow the content width: 3 from 896 px, 4 only from 1600 px. */
const PROMO_GRID_COLUMNS =
  "grid-cols-1 @2xl:grid-cols-2 @4xl:grid-cols-3 @[100rem]:grid-cols-4";

export function PromosSection({
  promos,
  loading,
  error,
  onEdit,
  onDelete,
  onToggleArchive,
  onToggleClient,
  access,
  grouping,
  onlyType,
  deletingIds,
}: {
  /** Splits the list into groups with counts; `promos` must then be the whole list. */
  grouping?: PromoGrouping;
  /** The type the list is filtered by: a promo of two types stays under this one only. */
  onlyType?: string;
  access: Pick<EffectiveWorkspaceAccess, "isOwner" | "permissionKeys"> | null | undefined;
  promos: Promo[];
  loading: boolean;
  error: unknown;
  /** Promos whose delete request has not answered yet. */
  deletingIds?: ReadonlySet<string>;
  onEdit: (promo: Promo) => void;
  onDelete: (promo: Promo) => void;
  onToggleArchive: (promo: Promo) => void;
  onToggleClient: (promo: Promo) => void;
}) {
  const tx = useUiText();
  const [closedGroups, setClosedGroups] = useState<ReadonlySet<string>>(new Set());
  const i18n = useOptionalI18n();
  const v2 = useAppearance().appearance.design === "v2";
  const grid = (shown: Promo[], catalog: PromoLeadType[]) => <MasonryGrid
    columnsClassName={v2 ? PROMO_GRID_COLUMNS : undefined}
    className={v2 ? "" : "xl:grid-cols-4"}
  >
    {shown.map((promo) => <PromoCard
      key={promo.id}
      promo={promo}
      leadTypeCatalog={catalog}
      onEdit={workspaceCan(access, "advertising.editAny") ? () => onEdit(promo) : undefined}
      onDelete={workspaceCan(access, "advertising.deleteAny") ? () => onDelete(promo) : undefined}
      onToggleArchive={workspaceCan(access, "advertising.editAny") ? () => onToggleArchive(promo) : undefined}
      onToggleClient={workspaceCan(access, "advertising.editAny") ? () => onToggleClient(promo) : undefined}
      canSend={workspaceCan(access, "posts.create")}
      deleting={deletingIds?.has(promo.id) ?? false}
    />)}
  </MasonryGrid>;
  const cards = (catalog: PromoLeadType[]) => grouping
    ? <PromoGroupList groups={groupPromos(promos, grouping, onlyType)} catalog={catalog} closed={closedGroups} onClosedChange={setClosedGroups}>
      {(shown) => grid(shown, catalog)}
    </PromoGroupList>
    : grid(promos, catalog);
  return (
    <div className={v2 ? "@container" : undefined}>
      {loading ? <LoadingState /> : null}
      {error ? (
        <ErrorState
          text={i18n?.t("ads.promo_load_failed") ?? tx("Failed to load promos.")}
        />
      ) : null}
      {!loading && !error && !promos.length ? (
        <EmptyState text={i18n?.t("ads.promo_empty") ?? tx("No promos yet.")} />
      ) : null}
      {promos.length ? (v2 && promos.some((promo) => promo.leadTypes?.length)
        ? <TypeCatalog>{cards}</TypeCatalog> : cards([])) : null}
    </div>
  );
}
