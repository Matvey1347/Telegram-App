"use client";

import type { ReactNode } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { TelegramEntityAvatar } from "@/components/features/telegram/telegram/telegram-entity-avatar";
import { Button } from "@/components/ui/primitives";
import { useUiText } from "@/i18n/ui-text";
import type { Promo } from "@/lib/api";
import type { PromoLeadType } from "@/lib/features/growth/marketing-api";
import { useOptionalI18n } from "@/providers/i18n-provider";
import type { PromoGroup } from "./promo-groups";
import { PromoTypeBadge, findPromoType } from "./promo-type-badge";

/** Promos under headings that fold, each with the number of promos in it. */
export function PromoGroupList({ groups, catalog, closed, onClosedChange, children }: {
  groups: PromoGroup[];
  catalog: PromoLeadType[];
  /** Ids of the folded groups; the parent keeps them while the list is read again. */
  closed: ReadonlySet<string>;
  onClosedChange: (closed: ReadonlySet<string>) => void;
  children: (promos: Promo[]) => ReactNode;
}) {
  const tx = useUiText();
  const i18n = useOptionalI18n();
  const toggle = (id: string) => {
    const next = new Set(closed);
    if (!next.delete(id)) next.add(id);
    onClosedChange(next);
  };
  const noClient = i18n?.t("ads.promo_no_client") ?? tx("No client");
  const noType = i18n?.t("ads.promo_no_type") ?? "No type";
  const allClosed = groups.every((group) => closed.has(group.id));
  const foldAll = allClosed
    ? i18n?.t("ads.promo_groups_open") ?? "Expand all"
    : i18n?.t("ads.promo_groups_close") ?? "Collapse all";

  const title = (group: PromoGroup) => {
    if (group.type) return <PromoTypeBadge name={group.type} type={findPromoType(catalog, group.type)} className="text-sm" />;
    if (group.type === null) return <span className="truncate">{noType}</span>;
    return <>
      {group.owner && <span aria-hidden className="inline-flex shrink-0"><TelegramEntityAvatar imageUrl={group.owner.photoUrl} kind={group.owner.kind} alt="" size="sm" /></span>}
      <span className="truncate">{group.owner?.name ?? noClient}</span>
    </>;
  };

  const section = (group: PromoGroup, nested = false) => {
    const open = !closed.has(group.id);
    const Chevron = open ? ChevronDown : ChevronRight;
    const Heading = nested ? "h3" : "h2";
    return <section key={group.id} className={nested ? "min-w-0" : "min-w-0 space-y-3"}>
      <Heading className="mb-3">
        <button type="button" aria-expanded={open} onClick={() => toggle(group.id)}
          className={`flex min-h-11 w-full min-w-0 items-center gap-2 rounded-lg text-left text-sm font-semibold ${nested ? "px-1" : "border border-neutral-800 bg-neutral-900 px-3"}`}>
          <Chevron size={16} className="shrink-0 text-neutral-400" aria-hidden />
          {title(group)}
          <span className="shrink-0 text-neutral-400">{group.promos.length}</span>
        </button>
      </Heading>
      {open && (group.owners
        ? <div className="space-y-2 sm:pl-3">{group.owners.map((owner) => section(owner, true))}</div>
        : children(group.promos))}
    </section>;
  };

  return <div className="space-y-3">
    {groups.length > 1 && <Button type="button" variant="secondary"
      onClick={() => onClosedChange(allClosed ? new Set() : new Set(groups.map((group) => group.id)))}>
      {foldAll}
    </Button>}
    {groups.map((group) => section(group))}
  </div>;
}
