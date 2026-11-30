"use client";

import { skipToken, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type { CrmChatActivity } from "@telegram-system/shared";
import { getCrmChatPresence } from "@/lib/features/growth/crm-inbox-api";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";
import { useCrmSalesCopy } from "./crm-sales-copy";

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
  if (typing > now) return "Печатает…";
  if (online > now) return "В сети";
  if (online > 0 || presence?.state === "RECENTLY") return "Был(а) недавно";
  if (presence?.state === "LAST_WEEK") return "Был(а) на этой неделе";
  if (presence?.state === "LAST_MONTH") return "Был(а) в этом месяце";
  if (presence?.state === "OFFLINE" && presence.at) {
    return `Был(а) в сети ${new Intl.DateTimeFormat("ru", { dateStyle: "short", timeStyle: "short" }).format(new Date(presence.at))}`;
  }
  return null;
}
