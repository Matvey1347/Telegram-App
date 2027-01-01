"use client";

import { Archive, BriefcaseBusiness, CheckCircle2, UserPlus } from "lucide-react";
import { useRememberedTab } from "@/hooks/use-remembered-tab";
import { useAppearance } from "@/providers/appearance-provider";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { useUiText } from "@/i18n/ui-text";
import { PromoLeadTypeManager } from "./promo-lead-type-manager";
import type { PromoGrouping } from "./promo-groups";
import { useState } from "react";
import { Button } from "@/components/ui/primitives";

const tabs = [
  { id: "active", label: "Active", key: "ads.promo_tab_active", Icon: CheckCircle2 },
  { id: "client", label: "Client", key: "ads.promo_tab_client", Icon: BriefcaseBusiness },
  { id: "leads", label: "Leads", key: "ads.promo_tab_leads", Icon: UserPlus },
  { id: "archive", label: "Archive", key: "ads.promo_tab_archive", Icon: Archive },
] as const;

export type PromoLibraryTab = (typeof tabs)[number]["id"];
export const PROMO_LIBRARY_TABS: readonly PromoLibraryTab[] = tabs.map((tab) => tab.id);

/** The remembered tab, never one the classic design does not show. */
export function usePromoLibraryTab(workspaceId: string | null | undefined) {
  const v2 = useAppearance().appearance.design === "v2";
  return useRememberedTab({
    scope: "ads-promo-library",
    workspaceId,
    allowedValues: v2 ? PROMO_LIBRARY_TABS : PROMO_LIBRARY_TABS.filter((tab) => tab !== "leads"),
    defaultValue: "active",
  });
}

/** Clients are grouped by client and «Заливы» by type; the other tabs stay one list. */
export function promoLibraryGrouping(tab: PromoLibraryTab): PromoGrouping | undefined {
  if (tab === "client") return "client";
  return tab === "leads" ? "type" : undefined;
}

/** The filter is part of the paginated server read, not a client-side slice. */
export function promoLibraryFilter(tab: PromoLibraryTab) {
  if (tab === "archive") return { archived: true };
  // The API of before leads creatives refuses a filter it does not know.
  if (tab === "leads") return { archived: false, isLeads: true };
  return { archived: false, isClient: tab === "client" };
}

export function PromoLibraryTabs({
  value,
  onChange,
  canCreateType = false,
  canManageType = false,
  onTypeRenamed,
}: {
  value: PromoLibraryTab;
  onChange: (tab: PromoLibraryTab) => void;
  canCreateType?: boolean;
  canManageType?: boolean;
  onTypeRenamed?: (oldName: string, newName: string) => void;
}) {
  const tx = useUiText();
  const i18n = useOptionalI18n();
  const v2 = useAppearance().appearance.design === "v2";
  const [managing, setManaging] = useState(false);
  const typesLabel = i18n?.t("ads.promo_types") ?? "Types";
  return (
    <div className="mb-4 flex flex-wrap items-start gap-2">
      <div
        className="flex flex-wrap gap-2"
        role="tablist"
        aria-label={i18n?.t("ads.promo_library") ?? tx("Promo library")}
      >
        {tabs.filter((tab) => v2 || tab.id !== "leads").map(({ id, label, key, Icon }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={value === id}
            onClick={() => onChange(id)}
            className={`inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-4 py-2 text-sm ${value === id ? "bg-blue-600 text-white" : "border border-neutral-700 text-neutral-300"}`}
          >
            <Icon size={16} aria-hidden="true" />
            {i18n?.t(key) ?? tx(label)}
          </button>
        ))}
      </div>
      {v2 && (canCreateType || canManageType) && <Button type="button" variant="secondary" onClick={() => setManaging(true)}>{typesLabel}</Button>}
      {managing && <PromoLeadTypeManager onClose={() => setManaging(false)} onRenamed={onTypeRenamed} />}
    </div>
  );
}
