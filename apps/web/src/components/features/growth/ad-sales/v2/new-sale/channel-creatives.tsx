"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { TelegramAdvertiserChannelCreatives } from "@telegram-system/shared";
import { StepField } from "@/components/ui/v2/step-parts";
import { telegramAdSalesApi } from "@/lib/api";
import { useI18n } from "@/providers/i18n-provider";
import { PromoTypeSelect } from "../../../ad-campaigns/promo-type-select";
import { LinkError } from "../../crm/crm-client-link-row";
import { channelCreativesKey, clientChannelsKey, linkErrorKey, useLinkText } from "../../crm/crm-client-link-text";

/** The type of the client's channel and when each creative was there; an older API answers 404 and there is no data. */
export function useChannelCreatives(advertiserId: string, channelId?: string | null) {
  return useQuery({
    queryKey: channelCreativesKey(advertiserId, channelId ?? ""),
    queryFn: () => telegramAdSalesApi.getAdvertiserChannelCreatives(advertiserId, channelId!),
    enabled: Boolean(advertiserId && channelId),
    retry: false,
    // A sale or a renamed type changes the answer from elsewhere, and another channel's answer is never this one's.
    staleTime: 0,
    placeholderData: undefined,
  });
}

/** When a creative was on this channel; nothing while the channel is not known. */
export function useCreativeUse(creatives?: TelegramAdvertiserChannelCreatives) {
  const { t } = useI18n(), { day } = useLinkText();
  return (promoId: string) => {
    if (!creatives) return undefined;
    const use = creatives.used.find(item => item.promoId === promoId);
    return use?.lastUsedAt ? t("newSale.creativeUsed", { date: day(use.lastUsedAt) })
      : use?.plannedAt ? t("newSale.creativePlanned", { date: day(use.plannedAt) }) : t("newSale.creativeUnused");
  };
}

/** The same type as on the client's channel card, changed without leaving the sale. */
export function ChannelTypeField({ advertiserId, channelId, creatives }: {
  advertiserId: string; channelId: string; creatives: TelegramAdvertiserChannelCreatives;
}) {
  const { t } = useI18n();
  const client = useQueryClient();
  const change = useMutation({
    mutationFn: (type: string) => telegramAdSalesApi.setAdvertiserChannelPromoType(advertiserId, channelId, type || null),
    onSuccess: saved => {
      client.setQueryData(channelCreativesKey(advertiserId, channelId), saved);
      void client.invalidateQueries({ queryKey: [...clientChannelsKey(advertiserId), false] });
    },
  });
  const label = t("newSale.creativeChannelType");
  return <div className="mb-2.5">
    <StepField label={label} plain hint={t(creatives.promoType ? "newSale.creativeChannelTypeHint" : "newSale.creativeChannelAnyHint")}>
      <PromoTypeSelect label={label} emptyLabel={t("crmClients.channels.anyPromoType")} value={creatives.promoType ?? ""}
        disabled={!creatives.canEdit || change.isPending} onChange={type => change.mutate(type)} />
    </StepField>
    <LinkError errorKey={linkErrorKey(change.error)} />
  </div>;
}
