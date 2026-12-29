"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/primitives";
import { formatDateTime } from "@/lib/date-format";
import { crmChatActionsApi } from "@/lib/features/growth/crm-chat-actions-api";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";
import { useCrmSalesCopy } from "./crm-sales-copy";

/** Chats removed from the CRM for good. "Allow again" resumes sync; old messages stay out. */
export function CrmBlockedChatsPanel() {
  const t = useCrmSalesCopy();
  const client = useQueryClient();
  const queryKey = telegramCrmKeys.blockedChats();
  const chats = useQuery({ queryKey, queryFn: ({ signal }) => crmChatActionsApi.blockedChats(signal), staleTime: 60_000 });
  const allow = useMutation({
    mutationFn: crmChatActionsApi.allowBlockedChat,
    onSuccess: () => client.invalidateQueries({ queryKey }),
  });
  return <section className="mt-5 rounded-2xl border border-neutral-800 bg-neutral-950/60 p-5" aria-labelledby="crm-blocked-chats-title">
    <h2 id="crm-blocked-chats-title" className="text-lg font-semibold text-white">{t("crmBlocked.title")}</h2>
    <p className="mt-1 max-w-3xl text-sm text-neutral-400">{t("crmBlocked.description")} {t("crmBlocked.allowHint")}</p>
    {chats.isError && <p role="alert" className="mt-3 text-sm text-rose-300">{t("crmBlocked.loadFailed")}</p>}
    {allow.isError && <p role="alert" className="mt-3 text-sm text-rose-300">{t("crmBlocked.allowFailed")}</p>}
    {chats.data?.length === 0 && <p className="mt-3 text-sm text-neutral-400">{t("crmBlocked.empty")}</p>}
    {chats.data?.length ? <ul className="mt-4 divide-y divide-neutral-800">
      {chats.data.map((chat) => <li key={chat.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
        <div className="min-w-0">
          <p className="break-words text-sm font-medium text-white">{chat.title}{chat.username ? <span className="ms-2 font-normal text-neutral-400">@{chat.username}</span> : null}</p>
          <p className="text-xs text-neutral-400">{[chat.accountName, t("crmBlocked.removedAt", { date: formatDateTime(chat.removedAt) })].filter(Boolean).join(" · ")}</p>
        </div>
        <Button variant="secondary" loading={allow.isPending && allow.variables === chat.id} disabled={allow.isPending} onClick={() => allow.mutate(chat.id)}>
          {t("crmBlocked.allow")}
        </Button>
      </li>)}
    </ul> : null}
  </section>;
}
