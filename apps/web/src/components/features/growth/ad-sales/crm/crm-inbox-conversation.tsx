"use client";

import { useEffect, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, Info } from "lucide-react";
import { ErrorState } from "@/components/ui/primitives";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { telegramUserAccountsApi } from "@/lib/api";
import { crmMessagesOptions } from "@/lib/features/growth/crm-chat-cache";
import { telegramCrmApi } from "@/lib/features/growth/telegram-crm-api";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";
import { telegramAccountKeys } from "@/lib/query-keys";
import { useCrmSalesWorkflow } from "@/lib/features/growth/use-crm-sales-workflow";
import { useCrmSalesCopy } from "./crm-sales-copy";
import { useCrmConversationActivity } from "./use-crm-conversation-activity";
import { CrmMessageThread } from "./crm-message-thread";
import { useUiText } from "@/i18n/ui-text";

export function CrmInboxConversation({ conversationId, peerId, canSendManual, onBack, onOpenDetails, displayName, photoUrl, detailsOpen }: {
  conversationId: string;
  peerId: string | null;
  canSendManual: boolean;
  onBack?: () => void;
  onOpenDetails?: () => void;
  displayName?: string;
  photoUrl?: string | null;
  detailsOpen?: boolean;
}) {
  const tx = useUiText();
  const t = useCrmSalesCopy();
  const client = useQueryClient();
  useEffect(() => {
    void client.prefetchInfiniteQuery(crmMessagesOptions(conversationId));
  }, [client, conversationId]);
  const workflow = useCrmSalesWorkflow(conversationId);
  const query = useQuery({ queryKey: telegramCrmKeys.conversationDetail(conversationId),
    queryFn: ({ signal }) => telegramCrmApi.getConversation(conversationId, signal), staleTime: 60_000 });
  const accounts = useQuery({ queryKey: telegramAccountKeys.accounts(), queryFn: telegramUserAccountsApi.list,
    enabled: query.isSuccess && canSendManual, staleTime: 24 * 60 * 60_000 });
  const selected = query.data;
  const activity = useCrmConversationActivity(conversationId, !!selected && (!peerId || selected.telegramCrmPeerId === peerId));
  const account = accounts.data?.find((item) => item.id === selected?.mtprotoAccountId);
  const peerTelegramUserId = selected?.peer.telegramUserId;
  const accountAvatar = useMemo(() =>
    account?.photoUrl && account.telegramUserId !== peerTelegramUserId
      ? { type: "image" as const, id: account.id, url: account.photoUrl, name: account.label }
      : undefined,
  [account, peerTelegramUserId]);
  const doNotContact = workflow.data?.outreachBlockedReason === "DO_NOT_CONTACT";
  const canSend = Boolean(!doNotContact && !workflow.isLoading && !workflow.error && canSendManual && account?.status === "connected" && account.isActive && account.crmSendEnabled);
  const disabledReason = doNotContact ? t("crmSales.dnc") : workflow.isLoading ? t("crmSales.loading") : workflow.error ? t("crmSales.loadError") : !canSendManual ? tx("You do not have permission to send manual CRM messages.")
    : accounts.error ? tx("Telegram account status could not be loaded. Sending is unavailable.")
    : accounts.isLoading ? tx("Loading Telegram account…") : tx("The Telegram account is disconnected, inactive or CRM Send is off.");
  const name = displayName || (selected ? [selected.peer.firstName, selected.peer.lastName].filter(Boolean).join(" ") ||
    (selected.peer.username ? `@${selected.peer.username}` : tx("Telegram contact")) : "Conversation");
  const back = <button type="button" aria-label={tx("Back to inbox")} onClick={onBack}
    className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-[var(--chat-icon,#d4d4d4)] hover:bg-[var(--chat-icon-hover,#262626)]"><ChevronLeft size={20} /></button>;
  if (query.isLoading) return <div className="flex h-full min-h-0 flex-col">
    <header className="flex shrink-0 items-center gap-2 border-b border-neutral-800 bg-neutral-900/95 px-3 py-2">{back}<IconAvatar label={name} size="md" className="!rounded-full" icon={photoUrl ? { type: "image", id: conversationId, url: photoUrl, name } : null} /><h2 className="truncate text-sm font-semibold text-white">{name}</h2></header>
    <p role="status" className="m-auto text-sm text-neutral-400">{tx("Loading messages…")}</p>
    <div className="shrink-0 border-t border-neutral-800 bg-neutral-900/95 p-3"><textarea disabled aria-label={tx("Message")} placeholder={tx("Write a message…")} rows={2} className="block w-full resize-none rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2 text-sm" /></div>
  </div>;
  if (query.error || !selected) return <div className="flex h-full min-h-0 flex-col"><div className="p-2">{back}</div><div className="m-auto w-full"><ErrorState text={tx("Could not load the chat")} onRetry={() => void query.refetch()} /></div></div>;
  if (peerId && selected.telegramCrmPeerId !== peerId) return <div className="p-4">{back}<p role="alert" className="mt-4 text-sm text-amber-300">{tx("This link no longer matches the selected Telegram contact.")}</p></div>;
  const cachedPhoto = photoUrl?.startsWith("data:image/webp;") &&
    !selected.peer.photoUrl?.startsWith("data:image/webp;") ? photoUrl : null;
  const selectedPhoto = cachedPhoto ?? selected.peer.photoUrl ?? photoUrl;
  const avatar = (!cachedPhoto && selected.peer.avatarPresentation) || (selectedPhoto ? {
    type: "image" as const, id: selected.peer.id, url: selectedPhoto, name,
  } : null);
  return <CrmMessageThread conversation={selected} canSendManual={canSend} sendDisabledReason={disabledReason} detailsOpen={detailsOpen}
    accountAvatar={accountAvatar}
    header={<div className="flex min-w-0 items-center gap-2">
      {back}
      <button type="button" aria-label={detailsOpen ? tx("Close profile") : tx("Open profile")} aria-expanded={Boolean(detailsOpen)} onClick={onOpenDetails} className="flex min-w-0 flex-1 items-center gap-2 rounded-xl py-0.5 text-left hover:bg-[var(--chat-icon-hover)]">
        <IconAvatar label={name} size="md" className="!rounded-full" icon={avatar} />
        <span className="min-w-0">
          <span className="block truncate text-sm font-semibold text-[var(--chat-text)]">{name}</span>
          {activity && <span className="block truncate text-xs text-[var(--chat-details)]">{activity}</span>}
        </span>
      </button>
      <button type="button" onClick={onOpenDetails} aria-label={detailsOpen ? tx("Hide client details") : tx("Show client details")} aria-expanded={Boolean(detailsOpen)} className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-[var(--chat-icon)] hover:bg-[var(--chat-icon-hover)]"><Info size={20} /></button>
    </div>} />;
}
