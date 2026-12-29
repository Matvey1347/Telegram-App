"use client";

import { skipToken, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type { CrmChatActivity } from "@telegram-system/shared";
import { getCrmChatPresence } from "@/lib/features/growth/crm-inbox-api";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";
import { useCrmSalesCopy } from "./crm-sales-copy";
import { useUiLocale, useUiText } from "@/i18n/ui-text";

type Activity = {
  typing?: Extract<CrmChatActivity, { kind: "typing" }>;
  presence?: Extract<CrmChatActivity, { kind: "presence" }>;
};

export function useCrmConversationPresence(conversationId: string, enabled = true) {
  return useQuery({
    queryKey: telegramCrmKeys.conversationPresence(conversationId),
    queryFn: ({ signal }) => getCrmChatPresence(conversationId, signal),
    enabled,
    staleTime: 5 * 60_000,
    retry: false,
    refetchOnWindowFocus: false,
  });
}

export function useCrmConversationActivity(conversationId: string, enabled: boolean) {
  const tx = useUiText();
  const uiLocale = useUiLocale();
  const { data } = useQuery<Activity>({
    queryKey: telegramCrmKeys.conversationActivity(conversationId),
    queryFn: skipToken,
    gcTime: 2 * 60_000,
  });
  const snapshot = useCrmConversationPresence(conversationId, enabled);
  const t = useCrmSalesCopy();
  const [now, setNow] = useState(Date.now);
  const typing = data?.typing?.activeUntil ? Date.parse(data.typing.activeUntil) : 0;
  const presence = data?.presence ?? snapshot.data?.presence;
  const online = presence?.state === "ONLINE" && presence.at ? Date.parse(presence.at) : 0;
  useEffect(() => {
    const observedAt = Date.now();
    const expirations = [typing, online].filter((at) => at > 0);
    const timers = expirations.map((at) => window.setTimeout(() => setNow(Date.now()), Math.max(0, at - observedAt + 5)));
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [typing, online]);

  if (snapshot.data?.peerKind === "BOT") return t("crmThread.bot");
  if (typing > now) return tx("Typing…");
  if (online > now) return tx("Online");
  if (online > 0 || presence?.state === "RECENTLY") return tx("Seen recently");
  if (presence?.state === "LAST_WEEK") return tx("Seen this week");
  if (presence?.state === "LAST_MONTH") return tx("Seen this month");
  if (presence?.state === "OFFLINE" && presence.at) {
    return tx("Last seen {at}", { at: new Intl.DateTimeFormat(uiLocale, { dateStyle: "short", timeStyle: "short" }).format(new Date(presence.at)) });
  }
  return null;
}
