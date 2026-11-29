"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CrmBoardManualStatus, CrmBoardStatus, CrmManualSalesStatus } from "@telegram-system/shared";
import { Bell, BellOff, CheckCheck, Clock3, Eye, Tag } from "lucide-react";
import { ActionMenu, ActionMenuItem } from "@/components/ui/action-menu";
import { ActionSubmenu } from "@/components/ui/action-submenu";
import { getCrmChatNotifications, setCrmChatNotifications } from "@/lib/features/growth/crm-inbox-api";
import { patchInboxConversation } from "@/lib/features/growth/crm-inbox-cache";
import { crmSalesWorkflowApi } from "@/lib/features/growth/crm-sales-workflow-api";
import { reconcileCrmSalesWorkflow } from "@/lib/features/growth/crm-sales-workflow-cache";
import { telegramCrmApi } from "@/lib/features/growth/telegram-crm-api";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";
import { CrmContactTagsEditor } from "./crm-contact-tags-editor";
import { CrmMoveStatusMenu } from "./crm-move-status-menu";

const muteOptions = [
  { seconds: 3600, label: "На 1 час" },
  { seconds: 28800, label: "На 8 часов" },
  { seconds: 259200, label: "На 3 дня" },
  { seconds: 2_147_483_647, label: "Бессрочно" },
];

export function CrmConversationMenu({ id, contactId, status, effectiveStatus, muteUntil, canEdit, onPreview, point, onDismiss }: {
  id: string;
  contactId?: string;
  status?: CrmManualSalesStatus | null;
  effectiveStatus?: CrmBoardStatus;
  muteUntil?: number | null;
  canEdit: boolean;
  onPreview: () => void;
  point: { x: number; y: number };
  onDismiss: () => void;
}) {
  const client = useQueryClient();
  const [openedAt] = useState(Date.now);
  const [section, setSection] = useState<"mute" | null>(null);
  const [tagsOpen, setTagsOpen] = useState(false);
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
    enabled: Boolean(contactId && tagsOpen),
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
  const move = useMutation({
    mutationFn: (manualStatus: CrmBoardManualStatus | null) => crmSalesWorkflowApi.setStatus(id, { manualStatus }),
    onSuccess: (workflow) => {
      reconcileCrmSalesWorkflow(client, workflow);
      void client.invalidateQueries({ queryKey: telegramCrmKeys.inboxFacets() });
      onDismiss();
    },
  });
  const muted = ((settings.data ? settings.data.muteUntil : muteUntil) ?? 0) > openedAt / 1000;
  const left = Math.max(8, Math.min(point.x, window.innerWidth - 264));
  const top = Math.max(8, Math.min(point.y, window.innerHeight - Math.min(360, window.innerHeight * 0.7) - 8));
  return createPortal(<div className="fixed z-[70]" style={{ left, top }}>
    <ActionMenu label="Действия с чатом" open hideTrigger onOpenChange={(open) => { if (!open) onDismiss(); }}
      menuClassName="absolute left-0 top-0 z-[70] max-h-[70dvh] w-64 max-w-[calc(100vw-1rem)] overflow-x-hidden overflow-y-auto rounded-xl border border-neutral-700 bg-neutral-900 p-1.5 shadow-xl">
      <div onClick={(event) => event.stopPropagation()}>
        <ActionMenuItem icon={<CheckCheck size={16} />} disabled={!canEdit || markRead.isPending} onClick={() => markRead.mutate()}>Отметить прочитанным</ActionMenuItem>
        <ActionMenuItem icon={<Eye size={16} />} onClick={() => { onDismiss(); onPreview(); }}>Предпросмотр</ActionMenuItem>
        {canEdit && <ActionMenuItem icon={muted ? <BellOff size={16} /> : <Bell size={16} />} disabled={notifications.isPending}
          onClick={() => muted ? notifications.mutate(0) : setSection(section === "mute" ? null : "mute")}>
          {muted ? "Включить уведомления" : "Выключить уведомления"}
        </ActionMenuItem>}
        {section === "mute" && <>
          {muteOptions.map(({ seconds, label }) => <ActionMenuItem key={seconds} icon={<Clock3 size={16} />}
            disabled={notifications.isPending} onClick={() => notifications.mutate(seconds)}>{label}</ActionMenuItem>)}
          {!settings.isSuccess && <ActionMenuItem icon={<Bell size={16} />} disabled={notifications.isPending}
            onClick={() => notifications.mutate(0)}>Включить уведомления</ActionMenuItem>}
        </>}
        {contactId && canEdit && <>
          <ActionSubmenu label="Назначить теги" icon={<Tag size={16} />} onOpenChange={setTagsOpen}>
            <div className="px-2 py-1">{contact.data ? <CrmContactTagsEditor contact={contact.data} canEdit inline />
              : <p role={contact.isError ? "alert" : "status"} className="py-2 text-xs text-neutral-400">{contact.isError ? "Теги недоступны" : "Загрузка тегов…"}</p>}</div>
          </ActionSubmenu>
          <CrmMoveStatusMenu status={status} effectiveStatus={effectiveStatus} disabled={move.isPending} onMove={move.mutate} />
        </>}
        {move.isError && <p role="alert" className="px-2.5 py-2 text-xs text-rose-300">Не удалось изменить статус.</p>}
        {markRead.isError && <p role="alert" className="px-2.5 py-2 text-xs text-rose-300">Не удалось отметить чат прочитанным в Telegram.</p>}
        {notifications.isError && <p role="alert" className="px-2.5 py-2 text-xs text-rose-300">Telegram не подтвердил изменение уведомлений.</p>}
      </div>
    </ActionMenu>
  </div>, document.body);
}
