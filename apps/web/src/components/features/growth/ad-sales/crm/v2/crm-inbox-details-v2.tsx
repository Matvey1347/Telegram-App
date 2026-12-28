"use client";

import { useUiText } from "@/i18n/ui-text";
import { useId, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { deriveCrmBoardStatus, type CrmContactDetail, type CrmConversationListItem, type CrmInboxConversationItem } from "@telegram-system/shared";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { Button, Modal } from "@/components/ui/primitives";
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
import { CrmSharedStatusDialog } from "../crm-shared-status-dialog";
import { useCrmSalesCopy } from "../crm-sales-copy";
import { CrmTagIcon, crmTagDisplayName, isCrmLocalTag } from "../crm-tag-presentation";
import { useCreateCrmClient } from "../use-create-crm-client";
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
  const create = useCreateCrmClient(conversation);
  // What was asked for before the chat had a client: it opens as soon as the card is there.
  const [asked, setAsked] = useState<{ chat: string; what: "price" | "channels" } | null>(null);
  const opening = asked?.chat === conversation.id ? asked.what : null;
  const createFor = (what: "price" | "channels") => {
    if (!create.isPending) create.mutate(undefined, { onSuccess: () => setAsked({ chat: conversation.id, what }) });
  };
  const canEdit = canManage || Boolean(canEditOwn && currentMemberId && contact.data?.ownerMemberId === currentMemberId);
  const username = peer.username?.replace(/^@/, "");
  const name = contact.data?.displayName || item?.contact?.displayName || [peer.firstName, peer.lastName].filter(Boolean).join(" ") || username || "Telegram";
  return <div className="space-y-3 text-sm">
    <div className="grid justify-items-center gap-0.5 px-9 text-center">
      <IconAvatar label={name} icon={peer.photoUrl ? { type: "image", id: peer.id, name, url: peer.photoUrl } : null} size="lg" className="mb-1 !size-14 !rounded-full" />
      <div className="font-semibold">{name}</div>
      {username && <a className="text-blue-300 hover:underline" href={`https://t.me/${encodeURIComponent(username)}`} target="_blank" rel="noreferrer">@{username}</a>}
    </div>
    {!contactId ? <div className="space-y-3">
      <p className="text-xs text-neutral-400">{t("crmDetails.noClient")}</p>
      {canManage && <div className="divide-y divide-neutral-800 border-y border-neutral-800">
        <Row label={t("crmDetails.leadPrice")} value={<span className="text-neutral-500">—</span>} onToggle={() => createFor("price")} />
        <Row label={t("crmDetails.channels")} value={<span className="text-neutral-500">{t("crmDetails.noChannels")}</span>} onToggle={() => createFor("channels")} />
      </div>}
      {canManage && <Button disabled={create.isPending} onClick={() => { setAsked(null); create.mutate(); }}>{t("crmDetails.createClient")}</Button>}
      {create.isError && <p role="alert" className="text-xs text-rose-300">{t("crmDetails.createFailed")}</p>}
    </div> : <>
      {contact.isError && <Failure text={t("crmDetails.loadFailed")} onRetry={() => void contact.refetch()} />}
      {contact.data ? <div className="divide-y divide-neutral-800 border-t border-neutral-800">
        {(item?.state ?? conversation.state) !== "ARCHIVED" && <StatusRow conversationId={conversation.id} contact={contact.data} item={item} canEdit={canEdit} peerName={[peer.firstName, peer.lastName].filter(Boolean).join(" ") || peer.username || "Telegram"} />}
        <TagsRow conversationId={conversation.id} contact={contact.data} canEdit={canEdit} />
        <div className="py-2 empty:hidden"><ClientLeadPrice advertiserId={contactId} canEdit={canEdit} compact startEditing={opening === "price"} /></div>
        <ChannelsRow contactId={contactId} name={name} canEdit={canEdit} startOpen={opening === "channels"} />
      </div> : !contact.isError && <p role="status" className="text-xs text-neutral-400">{t("crmDetails.loading")}</p>}
      {canViewSales && <CrmInboxPurchases contactId={contactId} conversationId={conversation.id} workspaceId={conversation.workspaceId} />}
    </>}
  </div>;
}

function Failure({ text, onRetry }: { text: string; onRetry: () => void }) {
  const t = useCrmSalesCopy();
  return <p role="alert" className="text-xs text-amber-200">{text}{" "}
    <button type="button" className="min-h-8 font-medium text-blue-300" onClick={onRetry}>{t("crmDetails.retry")}</button></p>;
}

/** The value and its button; `children` is the choice that opens under them. */
function Row({ label, value, open, onToggle, children }: { label: string; value: ReactNode; open?: boolean; onToggle?: () => void; children?: ReactNode }) {
  const t = useCrmSalesCopy();
  const id = useId();
  return <section aria-labelledby={id} className="py-2">
    <div className="flex items-start gap-2">
      <div className="min-w-0 flex-1">
        <h3 id={id} className="text-xs text-neutral-500">{label}</h3>
        <div className="mt-0.5 min-w-0 text-neutral-200">{value}</div>
      </div>
      {onToggle && <button type="button" aria-label={`${t(open ? "crmDetails.done" : "crmDetails.edit")}: ${label}`} aria-expanded={Boolean(open)} onClick={onToggle}
        className="min-h-11 shrink-0 rounded-lg px-2 text-xs font-medium text-blue-300 hover:bg-neutral-800 lg:min-h-8">{t(open ? "crmDetails.done" : "crmDetails.edit")}</button>}
    </div>
    {open && children ? <div className="mt-2">{children}</div> : null}
  </section>;
}

function StatusRow({ conversationId, contact, item, canEdit, peerName }: { conversationId: string; contact: CrmContactDetail; item?: CrmInboxConversationItem; canEdit: boolean; peerName: string }) {
  const t = useCrmSalesCopy();
  const columns = useCrmStatusColumns();
  const move = useCrmConversationStatus(conversationId, contact.id);
  const [open, setOpen] = useState(false);
  // While the server answers, the chosen status is shown even if the chat has already left the open list.
  const current = statusColumn(columns, move.isPending ? move.variables ?? "UNCLASSIFIED" : item?.clientStatus ?? deriveCrmBoardStatus(contact))!;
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

function ChannelsRow({ contactId, name, canEdit, startOpen }: { contactId: string; name: string; canEdit: boolean; startOpen: boolean }) {
  const t = useCrmSalesCopy();
  const [open, setOpen] = useState(startOpen);
  // The live list of the window below, so an added channel shows here at once.
  const channels = useQuery({
    queryKey: [...clientChannelsKey(contactId), false],
    queryFn: () => telegramAdSalesApi.listAdvertiserChannels(contactId, false),
    staleTime: 60_000,
  });
  // An API without client channels answers 404: there is nothing to show or change.
  if (failureOf(channels.error)?.status === 404) return null;
  const label = t("crmDetails.channels");
  return <>
    <Row label={label} open={open} onToggle={canEdit ? () => setOpen(true) : undefined}
      value={channels.data?.length ? <ul className="space-y-1">{channels.data.map((channel) => <li key={channel.id} className="flex min-w-0 items-center gap-2">
        <StepAvatar channel size="sm" name={channelName(channel.title)} url={channel.photoUrl} /><span className="min-w-0 wrap-anywhere">{channelName(channel.title)}</span></li>)}</ul>
        : channels.isError ? <Failure text={t("crmDetails.channelsFailed")} onRetry={() => void channels.refetch()} />
        : <span className="text-neutral-500">{t(channels.isPending ? "crmDetails.loading" : "crmDetails.noChannels")}</span>} />
    {open && <Modal open size="sm" title={`${label} · ${name}`} onClose={() => setOpen(false)}>
      <div className="[&>section]:border-0 [&>section]:pt-0"><CrmClientLinks advertiserId={contactId} canEdit={canEdit} compact /></div>
    </Modal>}
  </>;
}
