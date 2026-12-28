"use client";

import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useAppPathname } from "@/hooks/use-app-pathname";
import { Columns3, LayoutGrid, Radar } from "lucide-react";
import { Button } from "@/components/ui/primitives";
import { SegmentedControl } from "@/components/ui/v2/primitives";
import { useIsV2 } from "@/components/layout/v2/section-tabs";
import { CrmContactFiltersV2 } from "./v2/crm-contact-filters-v2";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { CrmContactList } from "./crm-contact-list";
import { LeadDiscoveryPage } from "./leads/lead-discovery-page";
import { useUiText } from "@/i18n/ui-text";

export function CrmClientViews({ canViewContacts, canViewLeads, initialContactId, initialConversationId }: {
  canViewContacts: boolean;
  canViewLeads: boolean;
  initialContactId?: string;
  initialConversationId?: string;
}) {
  const tx = useUiText();
  const v2 = useIsV2();
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = useAppPathname();
  const ru = useOptionalI18n()?.locale === "ru";
  const [selectedView, setView] = useState<"board" | "cards" | "leads">(
    canViewLeads && (searchParams.get("view") === "leads" || !canViewContacts) ? "leads" : "board",
  );
  const [openedLeads, setOpenedLeads] = useState(selectedView === "leads");
  const requestedView = searchParams.get("view");
  const view = requestedView === "leads" && canViewLeads ? "leads" : selectedView;
  const selectView = (nextView: "board" | "cards" | "leads") => {
    if (nextView === "leads") setOpenedLeads(true);
    setView(nextView);
    const params = new URLSearchParams(searchParams.toString());
    if (nextView === "leads") params.set("view", "leads");
    else params.delete("view");
    router.replace(params.size ? `${pathname}?${params}` : pathname, { scroll: false });
  };
  return <section>
    {v2 ? <div className="my-3"><SegmentedControl tabs ariaLabel={ru ? "Вид списка клиентов" : tx("Client view")} value={view} onChange={selectView} options={[
      ...(canViewContacts ? [{ value: "board" as const, label: ru ? "Доска" : "Board" }, { value: "cards" as const, label: ru ? "Список" : "List" }] : []),
      ...(canViewLeads ? [{ value: "leads" as const, label: ru ? "Поиск рекламодателей" : tx("Advertiser search") }] : []),
    ]} /></div> : (
      <div role="group" aria-label={ru ? "Вид списка клиентов" : tx("Client view")} className="mb-3 flex flex-wrap gap-2">
        {canViewContacts && <>
          <Button variant={view === "board" ? "primary" : "secondary"} aria-pressed={view === "board"} onClick={() => selectView("board")}><Columns3 size={16} />{ru ? "Доска" : tx("Board")}</Button>
          <Button variant={view === "cards" ? "primary" : "secondary"} aria-pressed={view === "cards"} onClick={() => selectView("cards")}><LayoutGrid size={16} />{ru ? "Карточки" : tx("Cards")}</Button>
        </>}
        {canViewLeads && <Button variant={view === "leads" ? "primary" : "secondary"} aria-pressed={view === "leads"} onClick={() => selectView("leads")}><Radar size={16} />{ru ? "Поиск рекламодателей" : tx("Advertiser search")}</Button>}
      </div>
    )}
    {canViewContacts && <div hidden={view === "leads"}><CrmContactList renderFilters={v2 ? (filters) => <CrmContactFiltersV2 {...filters} /> : undefined} view={view === "cards" ? "cards" : "board"} initialContactId={initialContactId} initialConversationId={initialConversationId} /></div>}
    {canViewLeads && (openedLeads || view === "leads") && <div hidden={view !== "leads"}><LeadDiscoveryPage /></div>}
  </section>;
}
