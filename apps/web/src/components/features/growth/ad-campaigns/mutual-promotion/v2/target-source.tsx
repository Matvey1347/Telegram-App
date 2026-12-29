"use client";

import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import type { CrossPromotionTargetInput } from "@telegram-system/shared";
import { promosApi, type Promo, type TelegramInviteLinkOption } from "@/lib/api";
import { useTelegramInviteLinkOptions } from "@/lib/features/telegram/use-telegram-invite-link-options";
import { isOwnPromo, usePromoChoices } from "../../promo-picker";
import { isExplicitPartnerLater } from "../../cross-promotion-submit-validation";

export type TargetSource = {
  promos: Promo[] | undefined;
  /** The chosen promo with its whole text, never the short list item. */
  promo?: Promo;
  link?: TelegramInviteLinkOption;
  loading: boolean;
  failed: boolean;
  promoLoading?: boolean;
  promoFailed?: boolean;
  linkLoading?: boolean;
  linkFailed?: boolean;
};

const isUsable = (promo: Promo) => isOwnPromo(promo) && !promo.archivedAt && promo.status !== "archived";

/** Mounted for the whole life of the window: the post and link must be ready even when their step was never opened. */
export function TargetSourceLoader({ target, onDefault, onSource }: {
  target: CrossPromotionTargetInput;
  onDefault: (channelId: string, patch: Partial<CrossPromotionTargetInput>) => void;
  onSource: (channelId: string, source: TargetSource) => void;
}) {
  const { telegramChannelId: channelId, promoId, inviteLinkId } = target;
  const key = target.clientId ?? channelId;
  const choices = usePromoChoices(channelId, true);
  const detail = useQuery({
    queryKey: ["cross-promotion", "promo-detail", promoId],
    queryFn: () => promosApi.get(promoId as string),
    enabled: Boolean(promoId),
    staleTime: 30_000,
  });
  const options = useTelegramInviteLinkOptions({ channelId, selectedId: inviteLinkId });
  const link = options.links.find((item) => item.id === inviteLinkId);
  const promo = promoId ? detail.data : undefined;
  const firstPromoId = choices.data?.find(isUsable)?.id;
  useEffect(() => {
    // "" means not chosen yet, null means "decide later".
    if (promoId === "" && firstPromoId) onDefault(key, { promoId: firstPromoId });
  }, [key, firstPromoId, onDefault, promoId]);
  const defaultLinkId = options.initialLink?.id;
  useEffect(() => {
    if (!isExplicitPartnerLater(target) && !inviteLinkId && defaultLinkId) onDefault(key, { inviteLinkId: defaultLinkId });
  }, [key, defaultLinkId, inviteLinkId, onDefault, target]);
  const loading = choices.isLoading || options.initialLoading || Boolean(promoId && detail.isLoading);
  const failed = choices.isError || detail.isError || Boolean(options.error);
  const promoLoading = Boolean(promoId && detail.isLoading), promoFailed = detail.isError;
  const linkLoading = options.initialLoading, linkFailed = Boolean(options.error);
  const promos = choices.data;
  useEffect(() => {
    onSource(key, { promos: promos?.filter((item) => isUsable(item) || item.id === promoId), promo, link, loading, failed, promoLoading, promoFailed, linkLoading, linkFailed });
  }, [key, failed, link, loading, onSource, promo, promoId, promos, promoLoading, promoFailed, linkLoading, linkFailed]);
  return null;
}
