"use client";

import type { ReactNode } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { TelegramEntityAvatar } from "@/components/features/telegram/telegram/telegram-entity-avatar";
import { useUiText } from "@/i18n/ui-text";
import type { Promo } from "@/lib/api";
import type { PromoLeadType } from "@/lib/features/growth/marketing-api";
import { useOptionalI18n } from "@/providers/i18n-provider";
import type { PromoGroup } from "./promo-groups";
import { PromoTypeBadge, findPromoType } from "./promo-type-badge";

/** Promos under headings that fold, each with the number of promos in it. One group is open at a time. */
export function PromoGroupList({ groups, catalog, open, onOpenChange, children }: {
  groups: PromoGroup[];
  catalog: PromoLeadType[];
  /** Ids of the open group and of the open owner inside it; the parent keeps them while the list is read again. */
  open: readonly string[];
  onOpenChange: (open: readonly string[]) => void;
  children: (promos: Promo[]) => ReactNode;
}) {
  const tx = useUiText();
  const i18n = useOptionalI18n();
  const toggle = (group: PromoGroup, depth: number) => {
    const outer = open.slice(0, depth);
    if (open[depth] === group.id) return onOpenChange(outer);
    // A single owner leaves nothing to choose, so it opens together with its type.
    const only = group.owners?.length === 1 ? [group.owners[0].id] : [];
    onOpenChange([...outer, group.id, ...only]);
  };
  const noClient = i18n?.t("ads.promo_no_client") ?? tx("No client");

  const title = (group: PromoGroup) => {
    if (group.type) return <PromoTypeBadge name={group.type} type={findPromoType(catalog, group.type)} className="text-sm" />;
    return <>
      {group.owner && <span aria-hidden className="inline-flex shrink-0"><TelegramEntityAvatar imageUrl={group.owner.photoUrl} kind={group.owner.kind} alt="" size="sm" /></span>}
      <span className="truncate">{group.owner?.name ?? noClient}</span>
    </>;
  };

  const section = (group: PromoGroup, depth = 0) => {
    const nested = depth > 0;
    const expanded = open[depth] === group.id;
    const Chevron = expanded ? ChevronDown : ChevronRight;
    const Heading = nested ? "h3" : "h2";
    return <section key={group.id} className={nested ? "min-w-0" : "min-w-0 space-y-3"}>
      <Heading className="mb-3">
        <button type="button" aria-expanded={expanded} onClick={() => toggle(group, depth)}
          className={`flex min-h-11 w-full min-w-0 items-center gap-2 rounded-lg text-left text-sm font-semibold ${nested ? "px-1" : "border border-neutral-800 bg-neutral-900 px-3"}`}>
          <Chevron size={16} className="shrink-0 text-neutral-400" aria-hidden />
          {title(group)}
          <span className="shrink-0 text-neutral-400">{group.promos.length}</span>
        </button>
      </Heading>
      {expanded && (group.owners
        ? <div className="space-y-2 sm:pl-3">{group.owners.map((owner) => section(owner, depth + 1))}</div>
        : children(group.promos))}
    </section>;
  };

  return <div className="space-y-3">
    {groups.map((group) => section(group))}
  </div>;
}
