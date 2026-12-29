"use client";

import { crmClientPhotoUrl } from "./crm-client-photo";
import { type ReactNode } from "react";
import Link from "@/components/navigation/link";
import { deriveCrmBoardStatus } from "@telegram-system/shared";
import type {
  CrmBoardManualStatus,
  CrmContactListItem,
  CrmTagSummary,
} from "@telegram-system/shared";
import {
  Contact,
  Tags,
  UserRound,
  X,
} from "lucide-react";
import { AdSaleReturnBadge } from "../ad-sale-return-field";
import { safeContactUrl, safeInstagramProfile } from "./manual/safe-contact-url";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { TelegramEntityAvatar } from "@/components/features/telegram/telegram/telegram-entity-avatar";
import { ActionMenu, ActionMenuItem } from "@/components/ui/action-menu";
import { ActionSubmenu } from "@/components/ui/action-submenu";
import { CrmContactTagsEditor } from "./crm-contact-tags-editor";
import {
  CrmContactRevenue,
  CrmCardPreviewPopover,
  DealMembersPreview,
} from "./crm-contact-card-support";
import type { CrmContactAction } from "./crm-contact-action-modal";
import {
  CrmTagIcon,
  isCrmLocalTag,
  crmTagDisplayName,
} from "./crm-tag-presentation";
import {
  CrmContactChannelMark,
  type CrmContactChannelName,
} from "./crm-contact-channel-mark";

import { CrmMoveStatusMenu } from "./crm-move-status-menu";
import { useCrmSalesCopy } from "./crm-sales-copy";
import { useUiText } from "@/i18n/ui-text";

export function CrmContactCard({
  contact,
  canViewSales,
  canEdit = false,
  onAction,
  onMoveStatus,
}: {
  contact: CrmContactListItem;
  canViewSales: boolean;
  /** Retained for callers while the card no longer exposes Create deal. */
  canCreateSales?: boolean;
  canEdit?: boolean;
  replyMutePending?: boolean;
  onReplyMuteChange?: (muted: boolean) => void;
  onMoveStatus?: (status: CrmBoardManualStatus | null) => void;
  onAction: (action: CrmContactAction) => void;
}) {
  const t = useCrmSalesCopy();
  const telegramUsername = contact.telegramUsername?.replace(/^@+/, "") || null;
  const displayName = contact.displayName.replace(/^@+/, "").trim();
  const hasDeals = contact.salesSummary.totalSalesCount > 0;
  const cardTags = contact.tags.filter(isCrmLocalTag);
  return (
    <article
      className={`break-inside-avoid rounded-xl border p-3 shadow-sm transition-colors ${
        contact.isUnassignedClient
          ? "border-dashed border-amber-800/70 bg-amber-950/10 hover:border-amber-700"
          : "border-neutral-800 bg-neutral-950 hover:border-neutral-700"
      }`}
    >
      <div className="flex items-start justify-between gap-4">
        {contact.isUnassignedClient ? (
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              aria-label={t("crmClients.card.unassignedIcon")}
              className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-amber-800/70 bg-amber-950/30 text-amber-300"
            >
              <UserRound size={22} aria-hidden="true" />
              <X
                size={12}
                strokeWidth={3}
                className="absolute bottom-1 right-0.5 rounded-full bg-amber-950"
                aria-hidden="true"
              />
            </span>
            <div className="min-w-0 flex-1">
              <h3 className="truncate text-sm font-semibold text-white">
                {t("crmClients.card.unassigned")}
              </h3>
              <p className="truncate text-xs text-amber-200/70">
                {t("crmClients.card.unassignedHint")}
              </p>
            </div>
          </div>
        ) : (
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            {contact.avatarPresentation ? (
              <IconAvatar icon={contact.avatarPresentation} label={contact.displayName} size="sm" />
            ) : <TelegramEntityAvatar
              imageUrl={crmClientPhotoUrl(
                contact.peer?.photoUrl,
                contact.photoUrl,
                telegramUsername,
              )}
              alt={contact.displayName}
              kind="person"
              size="sm"
            />}
            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 items-center gap-1.5">
                <h3
                  className="min-w-0 flex-1 truncate text-sm font-semibold text-white"
                  title={displayName || telegramUsername || contact.displayName}
                >
                  {displayName || telegramUsername || contact.displayName}
                </h3>
                {cardTags.length ? (
                  <div
                    className="flex shrink-0 items-center gap-1"
                    aria-label={t("crmClients.card.tags")}
                  >
                    {cardTags.slice(0, 2).map((tag) => (
                      <ContactTag key={tag.id} tag={tag} />
                    ))}
                    {cardTags.length > 2 ? (
                      <CrmCardPreviewPopover
                        label={t("crmClients.card.allTags", { count: cardTags.length })}
                        trigger={
                          <span className="inline-flex shrink-0 items-center rounded-full border border-neutral-800 px-1.5 py-0.5 text-[10px] text-neutral-400">
                            +{cardTags.length - 2}
                          </span>
                        }
                      >
                        <div className="absolute right-0 top-full z-30 mt-2 min-w-44 space-y-1 rounded-lg border border-neutral-700 bg-neutral-950 p-2 shadow-xl">
                          {cardTags.map((tag) => (
                            <div key={tag.id} className="px-1 py-1">
                              <ContactTag tag={tag} />
                            </div>
                          ))}
                        </div>
                      </CrmCardPreviewPopover>
                    ) : null}
                  </div>
                ) : null}
              </div>
              <ContactChannelsStatus contact={contact} />
            </div>
          </div>
        )}
        {!contact.isUnassignedClient ? (
          <div className="flex shrink-0 items-center gap-1">
            <ContactActionsMenu
              contact={contact}
              canEdit={canEdit}
              onMoveStatus={onMoveStatus}
              onAction={onAction}
            />
          </div>
        ) : null}
      </div>

      {contact.crossPromotions?.length ? (
        <div
          className="mt-2 flex gap-1 overflow-hidden"
          aria-label={t("crmClients.card.promotions")}
        >
          {contact.crossPromotions.slice(0, 2).map((plan) => (
            <Link
              key={plan.id}
              href={`/ad-campaigns/cross-promotion-plans?planId=${encodeURIComponent(plan.id)}`}
              className="inline-flex min-w-0 items-center gap-1 rounded-full border border-violet-800/70 bg-violet-950/20 px-1.5 py-0.5 text-[10px] text-violet-200 hover:bg-violet-950/45"
              title={`${plan.kind} · ${plan.status}`}
            >
              <IconAvatar
                icon={plan.iconPresentation}
                label={plan.title}
                size="xs"
                className="shrink-0 rounded-full"
              />
              <span className="truncate">{plan.title}</span>
              <span className="text-violet-400">↗</span>
            </Link>
          ))}
        </div>
      ) : null}
      {canViewSales && <DealSummary contact={contact} hasDeals={hasDeals} />}
    </article>
  );
}

function ContactTag({ tag }: { tag: CrmTagSummary }) {
  const tx = useUiText();
  const color = tag.color ?? "#737373";
  return (
    <span
      className="inline-flex max-w-36 items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-medium"
      style={{
        borderColor: `${color}80`,
        backgroundColor: `${color}22`,
        color,
      }}
      title={tag.name}
    >
      {tag.emojiPresentation && <CrmTagIcon tag={tag} />}
      <span className="truncate">{crmTagDisplayName(tag, tx)}</span>
    </span>
  );
}

function PurchasedChannels({ contact }: { contact: CrmContactListItem }) {
  const t = useCrmSalesCopy();
  const channels = contact.salesSummary.purchasedChannels ?? [];
  return (
    channels.length ? (
      <CrmCardPreviewPopover
        label={t(channels.length === 1 ? "crmClients.card.purchasedChannel" : "crmClients.card.purchasedChannels", { count: channels.length })}
        trigger={
          <span className="flex -space-x-1 rounded-full">
          {channels.slice(0, 3).map((channel) => (
            <TelegramEntityAvatar
              key={channel.id}
              imageUrl={channel.photoUrl}
              alt=""
              kind="channel"
              size="xs"
            />
          ))}
          {channels.length > 3 ? (
            <span className="relative flex h-5 min-w-5 items-center justify-center rounded-full border border-neutral-600 bg-neutral-800 px-1 text-[9px] text-white">
              +{channels.length - 3}
            </span>
          ) : null}
          </span>
        }
      >
        <div className="absolute right-0 top-full z-30 mt-2 min-w-56 space-y-1 rounded-lg border border-neutral-700 bg-neutral-950 p-2 shadow-xl">
          {channels.map((channel) => (
            <div
              key={channel.id}
              className="flex items-center gap-2 px-1 py-1"
            >
              <TelegramEntityAvatar
                imageUrl={channel.photoUrl}
                alt=""
                kind="channel"
                size="sm"
              />
              <span className="text-sm text-white">{channel.title}</span>
            </div>
          ))}
        </div>
      </CrmCardPreviewPopover>
    ) : null
  );
}

function DealSummary({
  contact,
  hasDeals,
}: {
  contact: CrmContactListItem;
  hasDeals: boolean;
}) {
  if (!hasDeals) return null;
  const purchasedChannels = contact.salesSummary.purchasedChannels ?? [];
  return (
    <div className="mt-2 grid grid-cols-[minmax(0,1fr)_auto] items-end gap-x-3 text-sm">
      <div className="min-w-0">
        <Metric
          label="💰"
          value={
            <span className="inline-flex items-baseline gap-1.5">
              <span>{contact.salesSummary.totalSalesCount} -</span>
              <CrmContactRevenue
                amounts={contact.salesSummary.revenueByCurrency}
              />
            </span>
          }
        />
        <AdSaleReturnBadge type={contact.salesSummary.lastDealReturnType ?? "UNSPECIFIED"} />
      </div>
      <div className="flex min-w-0 flex-col items-end text-right">
        <p className="text-[10px] uppercase text-neutral-500">📣</p>
        <div className="mt-0.5 flex min-h-5 items-center justify-end gap-1.5 text-[11px] text-neutral-400">
          {contact.salesSummary.dealMembers.length ? (
            <>
              <DealMembersPreview members={contact.salesSummary.dealMembers} />
              {purchasedChannels.length ? (
                <span aria-hidden="true" className="text-neutral-600">—</span>
              ) : null}
            </>
          ) : null}
          <PurchasedChannels contact={contact} />
        </div>
      </div>
    </div>
  );
}

function ContactActionsMenu({ contact, canEdit, onMoveStatus, onAction }: {
  contact: CrmContactListItem;
  canEdit: boolean;
  onMoveStatus?: (status: CrmBoardManualStatus | null) => void;
  onAction: (action: CrmContactAction) => void;
}) {
  const t = useCrmSalesCopy();
  return <ActionMenu label={t("crmClients.card.actions", { name: contact.displayName })}
    triggerClassName="grid size-8 place-items-center rounded-md text-neutral-300 hover:bg-neutral-800">
    {canEdit ? <ActionSubmenu label={t("crmClients.card.assignTags")} icon={<Tags size={17} />}>
      <div className="p-1.5"><CrmContactTagsEditor contact={contact} canEdit inline /></div>
    </ActionSubmenu> : <ActionMenuItem icon={<Tags size={17} />} onClick={() => onAction("tags")}>{t("crmClients.card.tagsAction")}</ActionMenuItem>}
    <ActionMenuItem icon={<Contact size={17} />} onClick={() => onAction("info")}>{t("crmClients.card.info")}</ActionMenuItem>
    {onMoveStatus && <CrmMoveStatusMenu status={contact.manualSalesStatus} effectiveStatus={deriveCrmBoardStatus(contact)} onMove={onMoveStatus} closeOnMove />}
  </ActionMenu>;
}

function OwnerPreview({ contact }: { contact: CrmContactListItem }) {
  const t = useCrmSalesCopy();
  if (!contact.ownerMember) return null;
  return (
    <CrmCardPreviewPopover
      label={t("crmClients.card.showManager", { name: contact.ownerMember.name })}
      trigger={
        <span
          className="flex shrink-0"
          title={t("crmClients.card.managerTitle", { name: contact.ownerMember.name })}
        >
          <IconAvatar
            icon={contact.ownerMember.avatarPresentation}
            label={contact.ownerMember.name}
            size="xs"
          />
        </span>
      }
    >
      <div className="absolute left-0 top-full z-30 mt-2 flex min-w-56 items-center gap-2 rounded-lg border border-neutral-700 bg-neutral-950 p-2 shadow-xl">
        <IconAvatar
          icon={contact.ownerMember.avatarPresentation}
          label={contact.ownerMember.name}
          size="xs"
        />
        <div>
          <p className="whitespace-nowrap text-xs text-neutral-200">
            {t("crmClients.card.manager", { name: contact.ownerMember.name })}
          </p>
          <p className="text-[11px] text-neutral-500">{t("crmClients.card.managerHint")}</p>
        </div>
      </div>
    </CrmCardPreviewPopover>
  );
}

function ContactChannelsStatus({ contact }: { contact: CrmContactListItem }) {
  const t = useCrmSalesCopy();
  const channels = contact.contactChannels;
  const contactChannels = channels.length ? (
    <>
        {channels.slice(0, 4).map((channel) => {
          const name = channelName(channel);
          const label = t(channel.isPrimary ? "crmClients.card.activeContact" : "crmClients.card.contact", {
            name: name === "Other" ? t("crmClients.card.otherChannel") : name,
          });
          return (
            <a
              key={channel.id}
              href={channelHref(channel)}
              target="_blank"
              rel="noreferrer"
              title={channel.type === "OTHER" && name === "Instagram" ? t("crmClients.card.legacyContact", { contact: label }) : label}
              className={`inline-flex rounded-full p-0.5 transition-opacity hover:opacity-100 ${channel.isPrimary ? "opacity-100" : "opacity-40"}`}
            >
              <CrmContactChannelMark channel={name} className="h-4 w-4" />
            </a>
          );
        })}
    </>
  ) : contact.replySummary.hasTelegramConversation ? (
    <span title={t("crmClients.card.telegramContact")}>
      <CrmContactChannelMark channel="Telegram" className="h-3.5 w-3.5" />
    </span>
  ) : null;
  if (!contact.ownerMember && !contactChannels) return null;
  return (
    <div className="mt-1 flex items-center gap-1.5" aria-label={t("crmClients.card.channels")}>
      <OwnerPreview contact={contact} />
      {contact.ownerMember && contactChannels ? (
        <span aria-hidden="true" className="text-neutral-600">—</span>
      ) : null}
      {contactChannels}
    </div>
  );
}

function channelName(channel: CrmContactListItem["contactChannels"][number]): CrmContactChannelName {
  if (channel.type === "TELEGRAM_USERNAME" || channel.type === "TELEGRAM_USER_ID") return "Telegram";
  const label = channel.label?.toLowerCase();
  if (channel.type === "INSTAGRAM" || label === "instagram") return "Instagram";
  if (label === "whatsapp") return "WhatsApp";
  if (label === "threads") return "Threads";
  return "Other";
}

function channelHref(channel: CrmContactListItem["contactChannels"][number]) {
  if(channel.type === "INSTAGRAM" && channel.instagram) return safeInstagramProfile(channel.instagram);
  if(channel.type === "OTHER" && channel.label?.toLowerCase() === "instagram") return undefined;
  return safeContactUrl(channel.type,channel.value);
}

function Metric({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div>
      <p className="text-[10px] uppercase text-neutral-500">{label}</p>
      <p className="mt-0.5 font-medium text-white">{value}</p>
    </div>
  );
}
