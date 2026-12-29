"use client";

import { isCrmBotPeer, type CrmConversationListItem } from "@telegram-system/shared";
import { useCrmSalesCopy } from "./crm-sales-copy";
import { useConversationCard } from "./use-conversation-card";

/** Stands in for the client card while it is being made, and for chats that need none. */
export function CrmConversationCardState({ conversation, canManage }: { conversation: CrmConversationListItem; canManage: boolean }) {
  const t = useCrmSalesCopy();
  const bot = isCrmBotPeer(conversation.peer);
  const card = useConversationCard(conversation, canManage && !bot);
  if (card.failed) return <p role="alert" className="text-xs text-amber-200">{t("crmDetails.loadFailed")}{" "}
    <button type="button" className="min-h-8 font-medium text-blue-300" onClick={card.retry}>{t("crmDetails.retry")}</button></p>;
  return <p role="status" className="text-xs text-neutral-400">{t(bot ? "crmDetails.botChat" : canManage ? "crmDetails.loading" : "crmDetails.cardLater")}</p>;
}
