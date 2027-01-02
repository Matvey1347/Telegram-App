"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { UserRound } from "lucide-react";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { useIsV2 } from "@/components/layout/v2/section-tabs";
import {
  deriveCrmBoardStatus,
  type CrmContactDetail,
  type CrmContactListItem,
} from "@telegram-system/shared";
import { authApi, workspaceMembersApi } from "@/lib/api";
import { authKeys, memberKeys } from "@/lib/query-keys";
import {
  telegramCrmApi,
  type UpdateCrmContactPayload,
} from "@/lib/features/growth/telegram-crm-api";
import {
  patchCrmContactCaches,
  telegramCrmKeys,
} from "@/lib/features/growth/telegram-crm-query";
import {
  EmptyState,
  ErrorState,
  FormField,
  LoadingState,
  Modal,
} from "@/components/ui/primitives";
import { MemberSelect } from "@/components/features/workspace/member-select";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { useContactInfoText } from "./crm-contact-info-text";
import { IconPicker } from "@/components/icons/icon-picker";
import { CrmChatWindow } from "./crm-chat-window";
import type { CrmContactChatPreview } from "./crm-contact-chat-preview";
import { LeadContactPreparations } from "./leads/lead-contact-preparations";
import { CrmContactDeals } from "./crm-contact-deals";
import { CrmContactInfoForm } from "./crm-contact-info-form";
import { CrmContactChannels } from "./crm-contact-channels";
import { CrmClientLinks } from "./crm-client-links";
import { showsLeadTerms } from "./crm-status-presentation";
import { CrmContactTagsEditor } from "./crm-contact-tags-editor";
import { CrmContactTasks } from "./crm-contact-tasks";
import { crmPermissions } from "./crm-permissions";
import { useUiText } from "@/i18n/ui-text";

export type CrmContactAction =
  | "conversations"
  | "deals"
  | "reminder"
  | "tags"
  | "info";

export const crmContactActionLabels: Record<CrmContactAction, string> = {
  conversations: "Conversations",
  deals: "Deals",
  reminder: "Reminder",
  tags: "Tags",
  info: "Contact info",
};

const crmContactActionSizes: Record<
  Exclude<CrmContactAction, "conversations">,
  "md" | "xl"
> = {
  deals: "xl",
  reminder: "md",
  tags: "md",
  info: "md",
};

type Props = {
  contactId: string;
  action: CrmContactAction;
  onClose: () => void;
  chatContactIds?: string[];
  chatPreviews?: Record<string, CrmContactChatPreview>;
  onSelectChat?: (contactId: string) => void;
  onMinimize?: () => void;
  initialConversationId?: string;
  initialContact?: CrmContactListItem;
};

export function CrmContactActionModal(props: Props) {
  if (props.action === "conversations") {
    return (
      <CrmChatWindow
        contactId={props.contactId}
        chatContactIds={props.chatContactIds ?? []}
        chatPreviews={props.chatPreviews}
        onSelectChat={props.onSelectChat}
        onMinimize={props.onMinimize}
        initialConversationId={props.initialConversationId}
        onClose={props.onClose}
      />
    );
  }
  return <CrmContactDetailActionModal {...props} action={props.action} />;
}

function CrmContactDetailActionModal({
  contactId,
  action,
  onClose,
  initialContact,
}: Props & { action: Exclude<CrmContactAction, "conversations"> }) {
  const [regionalBusy, setRegionalBusy] = useState(false);
  const t = useContactInfoText();
  const tx = useUiText();
  const i18n = useOptionalI18n();
  const v2 = useIsV2();
  const actionLabel = action === "info" ? (i18n?.t("crmClients.card.info") ?? tx("Contact info")) : tx(crmContactActionLabels[action]);
  const queryClient = useQueryClient();
  const detail = useQuery({
    queryKey: telegramCrmKeys.contactDetail(contactId),
    queryFn: ({ signal }) => telegramCrmApi.getContact(contactId, signal),
    enabled: !initialContact || (action !== "tags" && action !== "reminder"),
    retry: false,
  });
  const me = useQuery({
    queryKey: authKeys.me(),
    queryFn: authApi.me,
    staleTime: 5 * 60_000,
  });
  const members = useQuery({
    queryKey: memberKeys.membersSelect(),
    queryFn: workspaceMembersApi.select,
  });
  const permissions = crmPermissions(me.data?.workspace.access);
  const update = useMutation({
    mutationFn: (payload: UpdateCrmContactPayload) =>
      telegramCrmApi.updateContact(contactId, payload),
    onSuccess: (contact) => {
      const owner =
        contact.ownerMemberId === null
          ? null
          : members.data?.find((member) => member.id === contact.ownerMemberId);
      patchCrmContactCaches(queryClient, {
        ...contact,
        // PATCH returns the compact contact contract. Hydrate just the member
        // presentation from the already-loaded workspace member catalog so
        // this card updates immediately without refetching every client.
        ...(contact.ownerMemberId !== undefined
          ? {
              ownerMember: owner
                ? {
                    id: owner.id,
                    name: owner.user.name,
                    email: owner.user.email,
                    avatarPresentation: owner.avatarPresentation ?? null,
                  }
                : null,
            }
          : {}),
      });
    },
  });
  const syncTelegram = useMutation({
    mutationFn: (reference: string) =>
      telegramCrmApi.syncTelegramContact(contactId, reference),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: telegramCrmKeys.contactDetail(contactId),
      });
      await queryClient.invalidateQueries({
        queryKey: telegramCrmKeys.contactLists(),
      });
    },
  });
  // The list already contains every field needed by Contact info. Render it
  // immediately and let the detail request refresh richer relationships behind it.
  const contact =
    detail.data ??
    (initialContact ? detailFromListItem(initialContact) : undefined);
  const headerContact = contact ?? initialContact;
  const currentMemberId = members.data?.find(
    (member) => member.isCurrentUser,
  )?.id;
  const canEdit = Boolean(
    headerContact &&
    (permissions.canEditAll ||
      (permissions.canEditOwn &&
        currentMemberId === headerContact.ownerMemberId)),
  );
  return (
    <Modal
      open
      onClose={onClose}
      loading={update.isPending || syncTelegram.isPending}
      closeDisabled={regionalBusy}
      size={crmContactActionSizes[action]}
      titleIcon={v2 && headerContact ? null : undefined}
      title={
        headerContact ? (
          <span className="flex min-w-0 items-center gap-2.5">
            <ContactAvatar
              imageUrl={contactAvatarUrl(headerContact)}
            />
            <span className="truncate">
              {headerContact.displayName.replace(/^@+/, "")}
            </span>
            <span className="-ml-2.5 shrink-0 whitespace-pre"> · {actionLabel}</span>
          </span>
        ) : (
          actionLabel
        )
      }
    >
      {detail.isLoading && !initialContact ? (
        <LoadingState text={t("crmClients.info.loading")} />
      ) : null}
      {detail.error || (!detail.isLoading && !contact && !initialContact) ? (
        <ErrorState text={t("crmClients.info.loadError")} onRetry={() => void detail.refetch()} />
      ) : null}
      {action === "tags" && initialContact ? (
        <CrmContactTagsEditor contact={initialContact} canEdit={canEdit} />
      ) : null}
      {action === "reminder" && initialContact ? (
        <CrmContactTasks contact={initialContact} canEdit={canEdit} />
      ) : null}
      {contact &&
      action !== "tags" &&
      !(action === "reminder" && initialContact) ? (
        <ContactActionContent
          action={action}
          contact={contact}
          canEdit={canEdit}
          canViewSales={permissions.canViewSales}
          canEditAll={permissions.canEditAll}
          updatePending={update.isPending}
          updateError={Boolean(update.error)}
          onInfoSave={(payload) => update.mutate(payload, { onSuccess: onClose })}
          onSyncTelegram={(reference) => syncTelegram.mutate(reference)}
          regionalBusy={regionalBusy}
          onRegionalBusyChange={setRegionalBusy}
        />
      ) : null}
    </Modal>
  );
}

function ContactActionContent({
  action,
  contact,
  canEdit,
  canViewSales,
  canEditAll,
  updatePending,
  updateError,
  onInfoSave,
  onSyncTelegram,
  regionalBusy,
  onRegionalBusyChange,
}: {
  action: Exclude<CrmContactAction, "conversations">;
  contact: CrmContactDetail;
  canEdit: boolean;
  canViewSales: boolean;
  canEditAll: boolean;
  updatePending: boolean;
  updateError: boolean;
  onInfoSave: (payload: UpdateCrmContactPayload) => void;
  onSyncTelegram: (reference: string) => void;
  regionalBusy: boolean;
  onRegionalBusyChange: (busy: boolean) => void;
}) {
  const t = useContactInfoText();
  const tx = useUiText();
  const v2 = useIsV2();
  const [ownerMemberId, setOwnerMemberId] = useState(
    () => contact.ownerMemberId ?? "",
  );
  const [avatarIconId, setAvatarIconId] = useState(contact.avatarIconId ?? "");
  const [iconPending, setIconPending] = useState(false);
  const [avatarIcon, setAvatarIcon] = useState(contact.avatarPresentation ?? null);
  const ownerSelect = <MemberSelect
    allowAssignOthers
    unassignedLabel={t("channelReminders.unassigned")}
    aria-label={t("crmClients.info.owner")}
    value={ownerMemberId}
    onChange={setOwnerMemberId}
  />;
  if (action === "deals")
    return canViewSales ? (
      <CrmContactDeals contact={contact} />
    ) : (
      <EmptyState text={tx("You do not have access to Deals.")} />
    );
  if (action === "tags")
    return <CrmContactTagsEditor contact={contact} canEdit={canEdit} />;
  if (action === "reminder")
    return <CrmContactTasks contact={contact} canEdit={canEdit} />;
  return (
    <div className="space-y-4">
      {canEdit ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <IconPicker
              compact
              allowImages
              iconId={avatarIconId || null}
              icon={avatarIcon}
              bare={!avatarIconId}
              className="shrink-0 !bg-transparent !border-0"
              ariaLabel={t("crmClients.info.avatar")}
              avatarFallbackLabel={contact.displayName}
              transparentAvatarFallback
              triggerContent={<ContactAvatar imageUrl={avatarIcon?.type === "image" ? avatarIcon.url : undefined} icon={avatarIcon} />}
              onPendingChange={setIconPending}
              onChange={(value, icon) => { setAvatarIconId(value || ""); setAvatarIcon(icon ?? null); }}
            />
            <span className="min-w-0 break-words text-xs text-neutral-400">
              {t("crmClients.info.customAvatar")}
            </span>
          </div>
          {canEditAll ? (
            v2 ? <FormField label={t("crmClients.info.owner")}>{ownerSelect}</FormField> : ownerSelect
          ) : (
            <span className="self-center text-sm text-neutral-500">
              {t("crmClients.info.owner")}: {contact.ownerMember?.name || t("channelReminders.unassigned")}
            </span>
          )}
          {updateError ? (
            <p className="text-xs text-rose-300 sm:col-span-2">
              {t("crmClients.info.saveError")}
            </p>
          ) : null}
        </div>
      ) : null}
      <LeadContactPreparations contactId={contact.id} />
      <CrmContactChannels
        contactId={contact.id}
        canEdit={canEdit}
        telegramUsername={contact.telegramUsername}
        peerUsername={contact.peers[0]?.username}
        initialChannels={contact.contactChannels}
      />
      {/* A status changed elsewhere must not cut off channels that are being added. */}
      {(regionalBusy || showsLeadTerms(deriveCrmBoardStatus(contact))) && (
        <CrmClientLinks advertiserId={contact.id} canEdit={canEdit} onBusyChange={onRegionalBusyChange} />
      )}
      <CrmContactInfoForm
        contact={contact}
        canEdit={canEdit}
        pending={updatePending}
        saveDisabled={iconPending}
        error={updateError}
        onSave={(payload) =>
          onInfoSave({
            ...payload,
            ...(canEditAll ? { ownerMemberId: ownerMemberId || null } : {}),
            avatarIconId: avatarIconId || null,
          })
        }
        onSyncTelegram={onSyncTelegram}
      />
    </div>
  );
}

function ContactAvatar({ imageUrl, icon }: { imageUrl?: string | null; icon?: CrmContactDetail["avatarPresentation"] }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  if (icon && icon.type !== "image") return <IconAvatar icon={icon} decorative plain bordered={false} className="!bg-transparent" />;
  return <span className="relative inline-flex h-7 w-7 shrink-0 items-center justify-center text-neutral-500">
    {imageUrl && failedUrl !== imageUrl ? <img src={imageUrl} alt="" className="absolute inset-0 h-7 w-7 rounded-md object-cover" onError={() => setFailedUrl(imageUrl)} onLoad={(event) => { if (event.currentTarget.naturalWidth <= 1 || event.currentTarget.naturalHeight <= 1) setFailedUrl(imageUrl); }} /> : <UserRound size={20} aria-hidden="true" />}
  </span>;
}

function detailFromListItem(contact: CrmContactListItem): CrmContactDetail {
  return {
    ...contact,
    peers: contact.peer ? [contact.peer] : [],
    conversationAccounts: [],
    unreadCount: contact.replySummary.unreadCount,
    paymentSummary: [],
    counts: {
      conversations: contact.replySummary.hasTelegramConversation ? 1 : 0,
      deals: contact.activeDealCount,
      openTasks: 0,
      activities: 0,
    },
  };
}

function contactAvatarUrl(
  contact:
    | Pick<CrmContactDetail, "telegramUsername" | "peers">
    | Pick<CrmContactListItem, "telegramUsername" | "peer">,
) {
  const username = contact.telegramUsername?.replace(/^@+/, "");
  const photoUrl =
    "peers" in contact ? contact.peers[0]?.photoUrl : contact.peer?.photoUrl;
  return (
    photoUrl ??
    (username ? `https://t.me/i/userpic/320/${username}.jpg` : undefined)
  );
}
