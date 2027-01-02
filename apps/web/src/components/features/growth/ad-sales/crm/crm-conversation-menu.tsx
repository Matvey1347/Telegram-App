"use client";

import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CrmBoardStatus, CrmManualSalesStatus, CrmInboxTag, CrmTagSummary } from "@telegram-system/shared";
import { Archive, ArchiveRestore, Bell, BellOff, CheckCheck, Clock3, Eye, Radio, Tag, Trash2 } from "lucide-react";
import { ActionMenu, ActionMenuItem } from "@/components/ui/action-menu";
import { ActionSubmenu } from "@/components/ui/action-submenu";
import { getCrmChatNotifications, setCrmChatNotifications } from "@/lib/features/growth/crm-inbox-api";
import { findInboxConversation, patchInboxConversation } from "@/lib/features/growth/crm-inbox-cache";
import { telegramCrmApi } from "@/lib/features/growth/telegram-crm-api";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";
import { CrmContactTagsEditor } from "./crm-contact-tags-editor";
import { useCrmSalesCopy } from "./crm-sales-copy";
import { showsLeadTerms } from "./crm-status-presentation";
import { CrmMoveStatusMenu } from "./crm-move-status-menu";
import { useCrmConversationArchive } from "./use-crm-conversation-archive";
import { useCrmConversationStatus } from "./use-crm-conversation-status";
import { CrmSharedStatusDialog } from "./crm-shared-status-dialog";
import { useUiText } from "@/i18n/ui-text";

const muteOptions = [
  { seconds: 3600, label: "For 1 hour" },
  { seconds: 28800, label: "For 8 hours" },
  { seconds: 259200, label: "For 3 days" },
  { seconds: 2_147_483_647, label: "Forever" },
];

export function CrmConversationMenu({ id, contactId, status, effectiveStatus, muteUntil, archived, tags, canEdit, initialSubmenu, onDelete, onPreview, onChannels, point, onDismiss }: {
  id: string;
  contactId?: string;
  status?: CrmManualSalesStatus | null;
  effectiveStatus?: CrmBoardStatus;
  muteUntil?: number | null;
  canEdit: boolean;
  initialSubmenu?: "tags" | "status";
  archived?: boolean;
  tags?: CrmInboxTag[];
  /** Classic only: the new design has no preview. */
  onPreview?: () => void;
  onChannels?: () => void;
  onDelete?: () => void;
  point: { x: number; y: number };
  onDismiss: () => void;
}) {
  const tx = useUiText();
  const t = useCrmSalesCopy();
  const client = useQueryClient();
  const [openedAt] = useState(Date.now);
  const [section, setSection] = useState<"mute" | null>(null);
  const [submenu, setSubmenu] = useState<"tags" | "status" | null>(initialSubmenu ?? null);
  const queryKey = telegramCrmKeys.conversationNotifications(id);
  const settings = useQuery({
    queryKey,
    queryFn: ({ signal }) => getCrmChatNotifications(id, signal),
    staleTime: 60_000,
    retry: false,
  });
  const contact = useQuery({
    queryKey: telegramCrmKeys.contactDetail(contactId ?? "unassigned"),
    queryFn: ({ signal }) => telegramCrmApi.getContact(contactId!, signal),
    enabled: Boolean(contactId && canEdit),
    staleTime: 60_000,
  });
  const notifications = useMutation({
    mutationFn: (seconds: number) => setCrmChatNotifications(id, seconds),
    onSuccess: (result) => {
      client.setQueryData(queryKey, result);
      patchInboxConversation(client, id, { telegramMuteUntil: result.muteUntil });
      setSection(null);
    },
  });
  const markRead = useMutation({
    mutationFn: () => telegramCrmApi.markConversationRead(id),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: telegramCrmKeys.inboxConversations() });
      void client.invalidateQueries({ queryKey: telegramCrmKeys.conversationDetail(id) });
      void client.invalidateQueries({ queryKey: telegramCrmKeys.unread() });
      void client.invalidateQueries({ queryKey: telegramCrmKeys.inboxFacets() });
      onDismiss();
    },
  });
  const move = useCrmConversationStatus(id, contactId);
  const archive = useCrmConversationArchive();
  const dialogTags = useMemo<CrmTagSummary[]>(() => (tags ?? []).map((tag) => ({
    ...tag, assignmentMode: "MANUAL", isSystem: false, systemKey: null,
  })), [tags]);
  const displayedStatus = findInboxConversation(client, id)?.clientStatus ?? effectiveStatus;
  const muted = ((settings.data ? settings.data.muteUntil : muteUntil) ?? 0) > openedAt / 1000;
  const left = Math.max(8, Math.min(point.x, window.innerWidth - 264));
  const top = Math.max(8, Math.min(point.y, window.innerHeight - Math.min(360, window.innerHeight * 0.7) - 8));
  return createPortal(<>{!move.sharedChoice && <div className="fixed z-[70]" style={{ left, top }}>
    <ActionMenu label={tx("Chat actions")} open hideTrigger onOpenChange={(open) => { if (!open && !move.sharedChoice) onDismiss(); }}
      menuClassName="absolute left-0 top-0 z-[70] max-h-[70dvh] w-64 max-w-[calc(100vw-1rem)] overflow-x-hidden overflow-y-auto rounded-xl border border-neutral-700 bg-neutral-900 p-1.5 shadow-xl">
      <div onClick={(event) => event.stopPropagation()}>
        <ActionMenuItem icon={<CheckCheck size={16} />} disabled={!canEdit || markRead.isPending} onClick={() => markRead.mutate()}>{tx("Mark as read")}</ActionMenuItem>
        {onPreview && <ActionMenuItem icon={<Eye size={16} />} onClick={() => { onDismiss(); onPreview(); }}>{tx("Preview")}</ActionMenuItem>}
        {canEdit && <ActionMenuItem icon={muted ? <BellOff size={16} /> : <Bell size={16} />} disabled={notifications.isPending}
          onClick={() => muted ? notifications.mutate(0) : setSection(section === "mute" ? null : "mute")}>
          {muted ? tx("Unmute") : tx("Mute")}
        </ActionMenuItem>}
        {section === "mute" && <>
          {muteOptions.map(({ seconds, label }) => <ActionMenuItem key={seconds} icon={<Clock3 size={16} />}
            disabled={notifications.isPending} onClick={() => notifications.mutate(seconds)}>{tx(label)}</ActionMenuItem>)}
          {!settings.isSuccess && <ActionMenuItem icon={<Bell size={16} />} disabled={notifications.isPending}
            onClick={() => notifications.mutate(0)}>{tx("Unmute")}</ActionMenuItem>}
        </>}
        {canEdit && <ActionMenuItem icon={archived ? <ArchiveRestore size={16} /> : <Archive size={16} />}
          disabled={archive.isPending} onClick={() => archive.mutate({ id, archived: Boolean(archived) }, { onSuccess: onDismiss })}>{archived ? tx("Unarchive") : tx("Archive chat")}</ActionMenuItem>}
        {canEdit && <>
          {onChannels && showsLeadTerms(displayedStatus ?? status) && <ActionMenuItem icon={<Radio size={16} />} onClick={() => { onDismiss(); onChannels(); }}>{t("crmDetails.channelsAndPrice")}</ActionMenuItem>}
          <ActionSubmenu label={tx("Assign tags")} icon={<Tag size={16} />} open={submenu === "tags"} onOpenChange={(open) => setSubmenu(open ? "tags" : null)}>
            <div className="px-2 py-1">{!contactId ? <CrmContactTagsEditor contact={{ id, tags: dialogTags }} conversationId={id} canEdit inline />
              : contact.isError ? <p role="alert" className="py-2 text-xs text-neutral-400">{tx("Tags are unavailable")}</p>
              // Shows the dialog's loaded tags at once; edits unlock when the full contact record arrives.
              : <CrmContactTagsEditor contact={contact.data ?? { id: contactId, tags: dialogTags }} inboxConversationId={id} canEdit={Boolean(contact.data)} inline />}</div>
          </ActionSubmenu>
          {!archived && <CrmMoveStatusMenu status={status} effectiveStatus={displayedStatus} disabled={move.isPending}
            open={submenu === "status"} onOpenChange={(open) => setSubmenu(open ? "status" : null)} onMove={move.mutate} />}
        </>}
        {onDelete && <ActionMenuItem icon={<Trash2 size={16} />} danger onClick={() => { onDismiss(); onDelete(); }}>
          {t("crmThread.deleteConversation")}
        </ActionMenuItem>}
        {archive.isError && <p role="alert" className="px-2.5 py-2 text-xs text-rose-300">{tx("Could not change the chat archive.")}</p>}
        {move.isError && !move.sharedChoice && <p role="alert" className="px-2.5 py-2 text-xs text-rose-300">{tx("Could not change the status.")}</p>}
        {markRead.isError && <p role="alert" className="px-2.5 py-2 text-xs text-rose-300">{tx("Could not mark the chat read in Telegram.")}</p>}
        {notifications.isError && <p role="alert" className="px-2.5 py-2 text-xs text-rose-300">{tx("Telegram did not confirm the notification change.")}</p>}
      </div>
    </ActionMenu>
  </div>}<CrmSharedStatusDialog count={move.sharedChoice?.peerCount ?? null} person={(() => { const peer = findInboxConversation(client, id)?.peer; return [peer?.firstName, peer?.lastName].filter(Boolean).join(" ") || peer?.username || "Telegram"; })()} status={move.sharedChoice?.manualStatus ?? null} pending={move.isPending} error={move.sharedChoiceError}
    onClose={move.cancelSharedChoice} onChoose={move.confirmSharedChoice} /></>, document.body);
}
