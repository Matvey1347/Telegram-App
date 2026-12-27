"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  CRM_BOARD_MANUAL_STATUSES, CRM_NO_REPLY_DELAY_MS, deriveCrmBoardStatus,
  type CrmBoardManualStatus, type CrmBoardStatus, type CrmContactListItem,
} from "@telegram-system/shared";
import { useCrmSalesCopy } from "./crm-sales-copy";
import { useCrmStatusColumns } from "./use-crm-status-columns";
import { useEffect, useState, type ReactNode } from "react";
import { CrmUnansweredFollowUp } from "./crm-unanswered-follow-up";
import { ErrorState } from "@/components/ui/primitives";
import { telegramCrmApi } from "@/lib/features/growth/telegram-crm-api";
import { patchCrmContactCaches, telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";


const isManual = (value: string): value is CrmBoardManualStatus =>
  CRM_BOARD_MANUAL_STATUSES.some((status) => status === value);

export function CrmStatusBoard({ contacts, renderCard, canMove, canSend, view = "board", incomplete = false }: {
  contacts: CrmContactListItem[];
  view?: "board" | "cards";
  canSend: boolean;
  incomplete?: boolean;
  renderCard: (contact: CrmContactListItem, move?: (status: CrmBoardManualStatus | null) => void) => ReactNode;
  canMove: (contact: CrmContactListItem) => boolean;
}) {
  const t = useCrmSalesCopy();
  const columns = useCrmStatusColumns();
  const client = useQueryClient();
  const [dragging, setDragging] = useState<string | null>(null);
  const move = useMutation({
    mutationFn: ({ id, status }: { id: string; status: CrmBoardManualStatus | null }) =>
      telegramCrmApi.updateContact(id, { manualSalesStatus: status }),
    onSuccess: (contact) => {
      patchCrmContactCaches(client, contact);
      void client.invalidateQueries({ queryKey: telegramCrmKeys.inboxFacets() });
      void client.invalidateQueries({ queryKey: telegramCrmKeys.inboxConversations() });
    },
  });
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const next = Math.min(...contacts.flatMap((contact) => {
      if (!contact.lastOutboundAt) return [];
      const waitingSince = Math.max(
        Date.parse(contact.lastOutboundAt),
        contact.salesStatusChangedAt ? Date.parse(contact.salesStatusChangedAt) : -Infinity,
      );
      const due = waitingSince + CRM_NO_REPLY_DELAY_MS;
      return due > now && deriveCrmBoardStatus(contact, due) === "NO_REPLY" ? [due] : [];
    }));
    if (!Number.isFinite(next)) return;
    const timer = window.setTimeout(() => setNow(Date.now()), Math.max(0, next - Date.now()));
    return () => window.clearTimeout(timer);
  }, [contacts, now]);
  const groups = new Map<CrmBoardStatus, CrmContactListItem[]>();
  for (const contact of contacts) {
    const status = deriveCrmBoardStatus(contact, now);
    // A client whose column is not offered here must not vanish from the board.
    const key = columns.some((column) => column.key === status) ? status : "UNCLASSIFIED";
    const group = groups.get(key);
    if (group) group.push(contact);
    else groups.set(key, [contact]);
  }
  const requestMove = (contact: CrmContactListItem) => canMove(contact) && !move.isPending
    ? (status: CrmBoardManualStatus | null) => {
        if (status !== contact.manualSalesStatus) move.mutate({ id: contact.id, status });
      }
    : undefined;
  return (
    <>
      {move.isError && <ErrorState text={t((move.error as { response?: { data?: { code?: string } } })?.response?.data?.code === "CRM_SHARED_CONTACT" ? "crmDetails.sharedBoardBlocked" : "crmClients.status.moveFailed")} />}
      {view === "cards" ? <div data-crm-list className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {contacts.map((contact) => <div key={contact.id}>{renderCard(contact, requestMove(contact))}</div>)}
      </div> : <div className="grid snap-x auto-cols-[min(85vw,19rem)] grid-flow-col gap-3 overflow-x-auto pb-3">
        {columns.map(({ key, Icon, iconClass }) => {
          const label = t(`crmClients.status.${key}`);
          const items = groups.get(key) ?? [];
          return (
            <section
              key={key}
              aria-label={label}
              className="min-w-0 snap-start rounded-xl border border-neutral-800 bg-neutral-900/40 p-2"
              onDragOver={(event) => {
                if (dragging && isManual(key)) event.preventDefault();
              }}
              onDrop={(event) => {
                event.preventDefault();
                const contact = contacts.find(({ id }) => id === dragging);
                setDragging(null);
                if (contact && canMove(contact) && isManual(key) && !(groups.get(key) ?? []).some(({ id }) => id === contact.id) && !move.isPending) {
                  move.mutate({ id: contact.id, status: key });
                }
              }}
            >
              <h2 className="flex items-center gap-2 px-1 py-2 text-sm font-medium text-white">
                <Icon size={16} aria-hidden="true" className={`shrink-0 ${iconClass}`} />
                {label}
                <span className="ml-auto text-xs text-neutral-400">{incomplete ? "≥" : ""}{items.length}</span>
              </h2>
              {key === "NO_REPLY" && canSend && contacts.length ? <CrmUnansweredFollowUp workspaceId={contacts[0].workspaceId} /> : null}
              <div className="space-y-2">
                {items.map((contact) => (
                  <div key={contact.id} className="min-w-0">
                    <div draggable={canMove(contact) && !move.isPending} onDragStart={(event) => {
                      event.dataTransfer.effectAllowed = "move";
                      event.dataTransfer.setData("text/plain", contact.id);
                      setDragging(contact.id);
                    }} onDragEnd={() => setDragging(null)}>
                      {renderCard(contact, requestMove(contact))}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          );
        })}
      </div>}
    </>
  );
}
