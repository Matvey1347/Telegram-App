"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CrmConversationListItem } from "@telegram-system/shared";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { Button, ErrorState } from "@/components/ui/primitives";
import { telegramCrmApi } from "@/lib/features/growth/telegram-crm-api";
import { patchInboxConversation } from "@/lib/features/growth/crm-inbox-cache";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";
import { CrmContactTagsEditor } from "./crm-contact-tags-editor";
import { CrmInboxPurchases } from "./crm-inbox-purchases";
import { useUiText } from "@/i18n/ui-text";

export function CrmInboxDetails({
  conversation,
  canManage,
  canViewSales,
  canEditOwn = false,
  currentMemberId,
}: {
  conversation: CrmConversationListItem;
  canManage: boolean;
  canViewSales: boolean;
  canEditOwn?: boolean;
  currentMemberId?: string;
}) {
  const tx = useUiText();
  const client = useQueryClient();
  const contactId = conversation.contactId;
  const contact = useQuery({
    queryKey: telegramCrmKeys.chatContext(contactId ?? "unassigned"),
    queryFn: ({ signal }) => telegramCrmApi.getChatContext(contactId!, signal),
    enabled: Boolean(contactId),
    staleTime: 60_000,
  });
  const tagContact = useQuery({
    queryKey: telegramCrmKeys.contactDetail(contactId ?? "unassigned"),
    queryFn: ({ signal }) => telegramCrmApi.getContact(contactId!, signal),
    enabled: Boolean(contactId),
    staleTime: 60_000,
  });
  const promote = useMutation({
    mutationFn: () =>
      telegramCrmApi.promoteInboxPeer(conversation.telegramCrmPeerId, "LEAD"),
    onSuccess: (result) => {
      client.setQueryData(telegramCrmKeys.conversationDetail(conversation.id), {
        ...conversation,
        contactId: result.contact.id,
      });
      patchInboxConversation(client, conversation.id, {
        contact: {
          id: result.contact.id,
          displayName: result.contact.displayName,
          stage: result.contact.stage,
          nextContactAt: result.contact.nextContactAt,
        },
      });
      void client.invalidateQueries({
        queryKey: telegramCrmKeys.contactLists(),
      });
    },
  });
  const canEdit =
    canManage ||
    Boolean(
      canEditOwn &&
      currentMemberId &&
      contact.data?.ownerMemberId === currentMemberId,
    );
  const { peer } = conversation;
  const name = contact.data?.displayName || [peer.firstName, peer.lastName].filter(Boolean).join(" ") || peer.username || "Telegram";
  return (
    <div className="space-y-3 text-sm">
      <div className="grid justify-items-center gap-1 border-b border-neutral-800 pb-3 text-center">
        <IconAvatar label={name} icon={peer.photoUrl ? { type: "image", id: peer.id, name, url: peer.photoUrl } : null} size="lg" className="!size-12 !rounded-full" />
        <div className="font-semibold">{name}</div>
        {peer.username && <a className="text-blue-300 hover:underline" href={`https://t.me/${encodeURIComponent(peer.username.replace(/^@/, ""))}`} target="_blank" rel="noreferrer">@{peer.username.replace(/^@/, "")}</a>}
      </div>
      <section className="space-y-2">
        {contact.error ? (
          <p role="alert" className="text-xs text-amber-200">
            {tx("Could not refresh the client details.")}{" "}
            <button
              className="text-blue-300"
              onClick={() => void contact.refetch()}
            >
              {tx("Retry")}
            </button>
          </p>
        ) : null}
      </section>
      {!contactId ? (
        <div className="space-y-3">
          <p className="text-xs text-neutral-400">
            {tx("Link the chat to a client to assign tags.")}
          </p>
          {canManage ? (
            <Button
              disabled={promote.isPending}
              onClick={() => promote.mutate()}
            >
              {tx("Create CRM client")}
            </Button>
          ) : null}
          {promote.error ? (
            <p role="alert" className="text-xs text-rose-300">
              {tx("Client could not be created. Try again.")}
            </p>
          ) : null}
        </div>
      ) : (
        <>
          {tagContact.data ? <CrmContactTagsEditor key={tagContact.data.id} contact={tagContact.data} canEdit={canEdit} inline />
            : tagContact.error ? <ErrorState text={tx("Could not load tags")} onRetry={() => void tagContact.refetch()} />
            : <p role="status">{tx("Loading tags…")}</p>}
          {canViewSales ? (
            <CrmInboxPurchases
                contactId={contactId}
                conversationId={conversation.id}
                workspaceId={conversation.workspaceId}
              />
          ) : null}
        </>
      )}
    </div>
  );
}
