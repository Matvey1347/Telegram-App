"use client";

import { useQuery } from "@tanstack/react-query";
import { Link2 } from "lucide-react";
import type { TelegramAdvertiserLink } from "@telegram-system/shared";
import { StepAvatar, StepFold, StepIcon, StepRow } from "@/components/ui/v2/step-parts";
import { telegramAdSalesApi } from "@/lib/api";
import { useI18n } from "@/providers/i18n-provider";
import { clientLinksKey, useLinkText } from "../../crm/crm-client-link-text";

export function useSaleLinks(advertiserId: string) {
  return useQuery({
    queryKey: [...clientLinksKey(advertiserId), "sale"],
    queryFn: () => telegramAdSalesApi.listAdvertiserLinks(advertiserId, false, true),
    enabled: Boolean(advertiserId),
    placeholderData: undefined,
  });
}

export function ClientLinkChoice({ links, selected, choose }: {
  links: TelegramAdvertiserLink[]; selected?: string; choose: (link: TelegramAdvertiserLink) => void;
}) {
  const { t } = useI18n(), { day } = useLinkText();
  const groups = new Map<string, TelegramAdvertiserLink[]>();
  for (const link of links) {
    const key = link.channelId ?? `${link.advertiserId}:${link.channelName}`;
    const group = groups.get(key);
    if (group) group.push(link);
    else groups.set(key, [link]);
  }
  return <>{Array.from(groups, ([id, group]) => {
    const last = group.flatMap(link => link.lastUsedAt ?? []).sort().at(-1);
    return <StepFold key={id} defaultOpen={groups.size === 1 || group.some(link => link.id === selected)} title={<span className="flex items-center gap-2">
      <StepAvatar channel name={group[0].channelName} url={group[0].channelPhotoUrl} />
      <span className="min-w-0 break-all">{group[0].channelName}
      <span className="block text-[13px] font-normal text-neutral-500">{last ? t("newSale.link.lastUsed", { date: day(last) }) : t("newSale.link.never")}</span></span></span>}>
      {group.map(link => <StepRow key={link.id} mark="radio" checked={selected === link.id}
        title={<span className="break-all">{link.name || link.url}</span>} caption={link.name ? link.url : undefined}
        avatar={<StepIcon Icon={Link2} tone="green" />} onClick={() => choose(link)} />)}
    </StepFold>;
  })}</>;
}
