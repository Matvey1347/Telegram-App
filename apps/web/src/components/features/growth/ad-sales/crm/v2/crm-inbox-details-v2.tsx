"use client";

import { useUiText } from "@/i18n/ui-text";
import { useState } from "react";
import { CrmDetailRow as Row } from "../crm-detail-row";
import { useQuery } from "@tanstack/react-query";
import { deriveCrmBoardStatus, type CrmBoardStatus, type CrmContactDetail, type CrmConversationListItem, type CrmInboxConversationItem } from "@telegram-system/shared";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { Modal } from "@/components/ui/primitives";
import { StepAvatar } from "@/components/ui/v2/step-parts";
import { telegramAdSalesApi } from "@/lib/api";
import { channelName } from "@/lib/channel-name";
import { telegramCrmApi } from "@/lib/features/growth/telegram-crm-api";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";
import { crmBulkStatuses } from "../crm-bulk-apply";
import { clientChannelsKey, failureOf } from "../crm-client-link-text";
import { ClientLeadPrice } from "../crm-client-channel-price";
import { CrmClientLinks } from "../crm-client-links";
import { CrmContactTagsEditor } from "../crm-contact-tags-editor";
import { CrmInboxPurchases } from "../crm-inbox-purchases";
import { showsLeadTerms } from "../crm-status-presentation";
import { CrmSharedStatusDialog } from "../crm-shared-status-dialog";
import { useCrmSalesCopy } from "../crm-sales-copy";
import { CrmTagIcon, crmTagDisplayName, isCrmLocalTag } from "../crm-tag-presentation";
import { CrmConversationCardState } from "../crm-conversation-card-state";
import { useCrmConversationStatus } from "../use-crm-conversation-status";
import { statusColumn, useCrmStatusColumns } from "../use-crm-status-columns";

type Props = {
  conversation: CrmConversationListItem;
  /** The same chat in the open list: it knows the live status. A moved chat may have left that list. */
  item?: CrmInboxConversationItem;
  canManage: boolean;
  canEditOwn: boolean;
  currentMemberId?: string;
  canViewSales: boolean;
};

/** Who the chat is with, then one line per fact with its own "Change". */
export function CrmInboxDetailsV2({ conversation, item, canManage, canEditOwn, currentMemberId, canViewSales }: Props) {
  const t = useCrmSalesCopy();
  const { peer, contactId } = conversation;
  const contact = useQuery({
    queryKey: telegramCrmKeys.contactDetail(contactId ?? "unassigned"),
    queryFn: ({ signal }) => telegramCrmApi.getContact(contactId!, signal),
    enabled: Boolean(contactId),
    staleTime: 60_000,
  });
  const canEdit = canManage || Boolean(canEditOwn && currentMemberId && contact.data?.ownerMemberId === currentMemberId);
  const move = useCrmConversationStatus(conversation.id, contactId ?? undefined);
  // While the server answers, the chosen status is shown even if the chat has already left the open list.
  const status = move.isPending ? move.variables ?? "UNCLASSIFIED" : item?.clientStatus ?? (contact.data ? deriveCrmBoardStatus(contact.data) : "UNCLASSIFIED");
  const leads = showsLeadTerms(status);
  const username = peer.username?.replace(/^@/, "");
  const name = contact.data?.displayName || item?.contact?.displayName || [peer.firstName, peer.lastName].filter(Boolean).join(" ") || username || "Telegram";
  return <div className="space-y-3 text-sm">
    <div className="grid justify-items-center gap-0.5 px-9 text-center">
      <IconAvatar label={name} icon={peer.photoUrl ? { type: "image", id: peer.id, name, url: peer.photoUrl } : null} size="lg" className="mb-1 !size-14 !rounded-full" />
      <div className="font-semibold">{name}</div>
      {username && <a className="text-blue-300 hover:underline" href={`https://t.me/${encodeURIComponent(username)}`} target="_blank" rel="noreferrer">@{username}</a>}
    </div>
    {!contactId ? <CrmConversationCardState conversation={conversation} canManage={canManage} /> : <>
      {contact.isError && <Failure text={t("crmDetails.loadFailed")} onRetry={() => void contact.refetch()} />}
      {contact.data ? <div className="divide-y divide-neutral-800 border-t border-neutral-800">
        {(item?.state ?? conversation.state) !== "ARCHIVED" && <StatusRow move={move} status={status} canEdit={canEdit} peerName={[peer.firstName, peer.lastName].filter(Boolean).join(" ") || peer.username || "Telegram"} />}
        <TagsRow conversationId={conversation.id} contact={contact.data} canEdit={canEdit} />
        {leads && <ClientLeadPrice advertiserId={contactId} canEdit={canEdit} compact />}
        <ChannelsRow shown={leads} contactId={contactId} name={name} canEdit={canEdit} />
      </div> : !contact.isError && <p role="status" className="text-xs text-neutral-400">{t("crmDetails.loading")}</p>}
      {canViewSales && contact.data && <CrmInboxPurchases key={`${conversation.id}:${contactId}`} contactId={contactId} conversationId={conversation.id} workspaceId={conversation.workspaceId} dealCount={contact.data.counts.deals} />}
    </>}
  </div>;
}

function Failure({ text, onRetry }: { text: string; onRetry: () => void }) {
  const t = useCrmSalesCopy();
  return <p role="alert" className="text-xs text-amber-200">{text}{" "}
    <button type="button" className="min-h-8 font-medium text-blue-300" onClick={onRetry}>{t("crmDetails.retry")}</button></p>;
}

function StatusRow({ move, status, canEdit, peerName }: { move: ReturnType<typeof useCrmConversationStatus>; status: CrmBoardStatus; canEdit: boolean; peerName: string }) {
  const t = useCrmSalesCopy();
  const columns = useCrmStatusColumns();
  const [open, setOpen] = useState(false);
  const current = statusColumn(columns, status)!;
  return <><Row label={t("crmDetails.status")} open={open} onToggle={canEdit ? () => setOpen(!open) : undefined}
    value={<>
      <span className="flex items-center gap-1.5"><current.Icon size={15} aria-hidden className={current.iconClass} />{t(`crmClients.status.${current.key}`)}</span>
      {move.isError && !move.sharedChoice && <span role="alert" className="block text-xs text-rose-300">{t("crmDetails.statusFailed")}</span>}
    </>}>
    <div className="grid gap-0.5">
      {crmBulkStatuses.filter(({ key }) => columns.some((column) => column.key === key)).map(({ key, manualStatus, Icon, iconClass }) => <button key={key} type="button"
        aria-pressed={key === current.key} disabled={move.isPending} onClick={() => { setOpen(false); if (key !== current.key) move.mutate(manualStatus); }}
        className="flex min-h-11 items-center gap-2 rounded-lg px-2 text-left hover:bg-neutral-800 aria-pressed:bg-neutral-800 aria-pressed:font-medium lg:min-h-8">
        <Icon size={15} aria-hidden className={iconClass} />{t(`crmClients.status.${key}`)}</button>)}
    </div>
  </Row><CrmSharedStatusDialog count={move.sharedChoice?.peerCount ?? null} person={peerName} status={move.sharedChoice?.manualStatus ?? null} pending={move.isPending} error={move.sharedChoiceError}
    onClose={move.cancelSharedChoice} onChoose={move.confirmSharedChoice} /></>;
}

function TagsRow({ conversationId, contact, canEdit }: { conversationId: string; contact: CrmContactDetail; canEdit: boolean }) {
  const t = useCrmSalesCopy();
  const tx = useUiText();
  const [open, setOpen] = useState(false);
  const tags = contact.tags.filter(isCrmLocalTag);
  return <Row label={t("crmDetails.tags")} open={open} onToggle={canEdit ? () => setOpen(!open) : undefined}
    value={tags.length ? <ul className="flex flex-wrap gap-x-3 gap-y-1">{tags.map((tag) => <li key={tag.id} className="flex min-w-0 items-center gap-1.5"><CrmTagIcon tag={tag} />{crmTagDisplayName(tag, tx)}</li>)}</ul>
      : <span className="text-neutral-500">{t("crmDetails.noTags")}</span>}>
    <CrmContactTagsEditor contact={contact} canEdit inline hideLabel inboxConversationId={conversationId} />
  </Row>;
}

/** An open window stays when the status changes elsewhere: channels may be being added in it. */
function ChannelsRow({ shown, contactId, name, canEdit }: { shown: boolean; contactId: string; name: string; canEdit: boolean }) {
  const t = useCrmSalesCopy();
  const [open, setOpen] = useState(false);
  const [regionalBusy, setRegionalBusy] = useState(false);
  // The live list of the window below, so an added channel shows here at once.
  const channels = useQuery({
    queryKey: [...clientChannelsKey(contactId), false],
    queryFn: () => telegramAdSalesApi.listAdvertiserChannels(contactId, false),
    enabled: shown || open,
    staleTime: 60_000,
  });
  // An API without client channels answers 404: there is nothing to show or change.
  if ((!shown && !open) || failureOf(channels.error)?.status === 404) return null;
  const label = t("crmDetails.channels");
  return <>
    <Row label={label} open={open} onToggle={canEdit ? () => setOpen(true) : undefined}
      value={channels.data?.length ? <ul className="space-y-1">{channels.data.map((channel) => <li key={channel.id} className="flex min-w-0 items-center gap-2">
        <StepAvatar channel size="sm" name={channelName(channel.title)} url={channel.photoUrl} /><span className="min-w-0 wrap-anywhere">{channelName(channel.title)}</span></li>)}</ul>
        : channels.isError ? <Failure text={t("crmDetails.channelsFailed")} onRetry={() => void channels.refetch()} />
        : <span className="text-neutral-500">{t(channels.isPending ? "crmDetails.loading" : "crmDetails.noChannels")}</span>} />
    {open && <Modal open size="sm" title={`${label} · ${name}`} closeDisabled={regionalBusy} onClose={() => setOpen(false)}>
      <div className="[&>section]:border-0 [&>section]:pt-0"><CrmClientLinks advertiserId={contactId} canEdit={canEdit} compact onBusyChange={setRegionalBusy} /></div>
    </Modal>}
  </>;
}
