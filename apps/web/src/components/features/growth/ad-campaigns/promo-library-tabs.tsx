"use client";

import { Archive, BriefcaseBusiness, CheckCircle2 } from "lucide-react";

const tabs = [
  { id: "active", label: "Active", Icon: CheckCircle2 },
  { id: "client", label: "Client", Icon: BriefcaseBusiness },
  { id: "archive", label: "Archive", Icon: Archive },
] as const;

export type PromoLibraryTab = (typeof tabs)[number]["id"];
export const PROMO_LIBRARY_TABS: readonly PromoLibraryTab[] = tabs.map((tab) => tab.id);

/** The filter is part of the paginated server read, not a client-side slice. */
export function promoLibraryFilter(tab: PromoLibraryTab) {
  return tab === "archive"
    ? { archived: true }
    : { archived: false, isClient: tab === "client" };
}

export function PromoLibraryTabs({
  value,
  onChange,
}: {
  value: PromoLibraryTab;
  onChange: (tab: PromoLibraryTab) => void;
}) {
  return (
    <div
      className="mb-4 flex flex-wrap gap-2"
      role="tablist"
      aria-label="Promo library"
    >
      {tabs.map(({ id, label, Icon }) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={value === id}
          onClick={() => onChange(id)}
          className={`inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-4 py-2 text-sm ${value === id ? "bg-blue-600 text-white" : "border border-neutral-700 text-neutral-300"}`}
        >
          <Icon size={16} aria-hidden="true" />
          {label}
        </button>
      ))}
    </div>
  );
}
