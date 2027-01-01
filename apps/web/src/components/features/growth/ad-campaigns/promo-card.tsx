"use client";

import { useState } from "react";
import {
  Archive,
  ArchiveRestore,
  BarChart3,
  BriefcaseBusiness,
  LoaderCircle,
  Megaphone,
  Send,
} from "lucide-react";
import { normalizeTelegramPostMediaItems } from "@telegram-system/shared";
import { IconAvatar } from "@/components/icons/icon-avatar";
import type { Promo } from "@/lib/api";
import type { TranslationKey } from "@/i18n/catalog";
import { useAppearance } from "@/providers/appearance-provider";
import { useOptionalI18n } from "@/providers/i18n-provider";
import {
  CardActionsMenu,
  CardMenuAction,
} from "@/components/ui/card-actions-menu";
import { TelegramEntityAvatar } from "@/components/features/telegram/telegram/telegram-entity-avatar";
import { TelegramPostPreview } from "@/components/features/telegram/telegram/telegram-post-preview";
import { PromoQuickSendModal } from "./promo-quick-send-modal";
import { renderPromoInviteLink } from "./promo-invite-template";
import { useUiText } from "@/i18n/ui-text";
import type { PromoLeadType } from "@/lib/features/growth/marketing-api";

/**
 * Whose creative this is, by avatar alone: the client a client promo is made
 * for, otherwise our channel. The name is a hint, not a line of the card.
 */
function promoOwner(promo: Promo) {
  if ((promo.isClient || promo.isLeads) && promo.advertiser)
    return {
      kind: "person" as const,
      name: promo.advertiser.displayName,
      photoUrl: promo.advertiser.photoUrl,
    };
  return promo.telegramChannel
    ? {
        kind: "channel" as const,
        name: promo.telegramChannel.title,
        photoUrl: promo.telegramChannel.photoUrl,
      }
    : null;
}

/** Darken the palette on the light preview header for readable small text. */
function typeTextColor(color?: string | null) {
  if (!color || !/^#[\da-f]{6}$/i.test(color)) return "#525252";
  const channels = [1, 3, 5].map((offset) => Math.floor(parseInt(color.slice(offset, offset + 2), 16) * 0.55));
  return `rgb(${channels.join(", ")})`;
}

export function PromoCard({
  promo,
  onEdit,
  onDelete,
  onToggleArchive,
  onToggleClient,
  botActions,
  canSend = true,
  deleting = false,
  leadTypeCatalog = [],
}: {
  promo: Promo;
  leadTypeCatalog?: PromoLeadType[];
  onEdit?: () => void;
  onDelete?: () => void;
  canSend?: boolean;
  /** The delete request is in flight: show the loader and hide every action. */
  deleting?: boolean;
  botActions?: { onPlace?: () => void; onAnalytics: () => void };
  onToggleArchive?: () => void;
  onToggleClient?: () => void;
}) {
  const tx = useUiText();
  const i18n = useOptionalI18n();
  // Bot-ad cards and the classic design keep their layout.
  const v2 = useAppearance().appearance.design === "v2";
  const named = v2 && !botActions;
  const tr = (key: TranslationKey, fallback: string) =>
    i18n?.t(key) ?? tx(fallback);
  const [quickSendOpen, setQuickSendOpen] = useState(false);
  const imageUrls = promo.imageUrls?.length
    ? promo.imageUrls
    : promo.previewImageUrl
      ? [promo.previewImageUrl]
      : promo.imageData
        ? [promo.imageData]
        : [];
  const post = {
    text: promo.text || promo.previewText || "",
    plainText: promo.plainText,
    formattedHtml: promo.formattedHtml,
    imageUrls,
    mediaItems: normalizeTelegramPostMediaItems(promo.mediaItems, imageUrls),
    buttonRows: promo.buttonRows ?? [],
  };
  const previewPost = promo.defaultInviteLink?.url
    ? renderPromoInviteLink(post, promo.defaultInviteLink.url)
    : post;
  const owner = promoOwner(promo);
  const firstType = promo.leadTypes?.[0];
  const typeInfo = leadTypeCatalog.find((item) => item.name.toLocaleLowerCase("ru") === firstType?.toLocaleLowerCase("ru"));
  const hasMenu = Boolean(
    onEdit || onDelete || onToggleArchive || onToggleClient || botActions || canSend,
  );

  const menu = hasMenu && !deleting ? (
    <CardActionsMenu
      label={
        i18n?.t("ads.promo_actions_for", { title: promo.title }) ??
        tx("Actions for {title}", { title: promo.title })
      }
      triggerClassName={
        named
          ? "rounded-full !text-[#101512] hover:!bg-white/70"
          : undefined
      }
      onEdit={onEdit}
      editLabel={tr("ads.promo_action_edit", "Edit")}
      onDelete={onDelete}
      deleteLabel={tr("ads.promo_action_delete", "Delete")}
    >
      {botActions?.onPlace ? (
        <CardMenuAction
          label={tr("ads.promo_action_place", "Create placement")}
          icon={<Megaphone size={16} />}
          onClick={botActions.onPlace}
        />
      ) : null}
      {botActions ? (
        <CardMenuAction
          label={tr("ads.promo_action_analytics", "View analytics")}
          icon={<BarChart3 size={16} />}
          onClick={botActions.onAnalytics}
        />
      ) : canSend ? (
        <CardMenuAction
          label={tr("ads.promo_action_send", "Send to bot")}
          icon={<Send size={16} />}
          onClick={() => setQuickSendOpen(true)}
        />
      ) : null}
      {onToggleClient && !promo.isLeads ? (
        <CardMenuAction
          label={
            promo.isClient
              ? tr("ads.promo_action_to_own", "Move to own promos")
              : tr("ads.promo_action_to_client", "Move to client promos")
          }
          icon={<BriefcaseBusiness size={16} />}
          onClick={onToggleClient}
        />
      ) : null}
      {onToggleArchive ? (
        <CardMenuAction
          label={
            promo.archivedAt
              ? tr("ads.promo_action_restore", "Restore from archive")
              : tr("ads.promo_action_archive", "Archive")
          }
          icon={
            promo.archivedAt ? (
              <ArchiveRestore size={16} />
            ) : (
              <Archive size={16} />
            )
          }
          onClick={() => onToggleArchive?.()}
        />
      ) : null}
    </CardActionsMenu>
  ) : null;

  const header = (
    <div className="telegram-preview-header flex w-full items-center gap-1.5 rounded-2xl p-1">
      <div className="flex min-w-0 flex-1 items-center gap-2 pr-2">
        {owner ? (
          <span className="shrink-0" title={owner.name}>
            <TelegramEntityAvatar
              imageUrl={owner.photoUrl}
              kind={owner.kind}
              alt={owner.name}
              size="sm"
            />
          </span>
        ) : null}
        {promo.iconPresentation ? (
          <IconAvatar icon={promo.iconPresentation} size="xs" decorative />
        ) : null}
        <p
          className={`line-clamp-2 min-w-0 break-words text-sm font-semibold leading-tight ${owner ? "" : "pl-2"}`}
          title={promo.title}
        >
          {promo.title}
        </p>
      </div>
      {firstType ? <div className="flex max-w-[42%] min-w-0 shrink-0 items-center gap-1 rounded bg-white px-1 text-xs font-medium" title={promo.leadTypes?.join(", ")}>
        {typeInfo?.iconPresentation && <IconAvatar icon={typeInfo.iconPresentation} size="xs" decorative plain />}
        <span className="min-w-0 truncate" style={{ color: typeTextColor(typeInfo?.color) }}>{firstType}</span>
        {promo.leadTypes && promo.leadTypes.length > 1 && <span className="shrink-0" style={{ color: "#525252" }}>+{promo.leadTypes.length - 1}</span>}
      </div> : null}
      {menu ? <div className="shrink-0">{menu}</div> : null}
    </div>
  );

  const creator = promo.createdByUser?.name?.trim() || tx("Unknown creator");

  return (
    <article
      aria-busy={deleting || undefined}
      className="relative overflow-hidden rounded-2xl border border-neutral-800 bg-neutral-950/80 transition-colors hover:border-neutral-700"
    >
      {deleting ? (
        <div
          role="status"
          aria-label={tx("Deleting…")}
          className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-neutral-950/70 text-sm text-neutral-200"
        >
          <LoaderCircle size={22} aria-hidden className="animate-spin" />
          <span>{tx("Deleting…")}</span>
        </div>
      ) : null}
      {named ? null : (
        <div className="flex min-h-12 items-center justify-between gap-3 border-b border-neutral-800 px-3 py-2">
          {botActions ? (
            <div className="flex min-w-0 items-center gap-2">
              {promo.iconPresentation ? (
                <IconAvatar icon={promo.iconPresentation} size="xs" decorative />
              ) : null}
              <p className="truncate text-sm font-medium" title={promo.title}>
                {promo.title}
              </p>
            </div>
          ) : (
            <p
              className="min-w-0 truncate text-xs text-neutral-400"
              title={tx("Created by {creator}", { creator })}
            >
              {tx("Created by")}{" "}
              <span className="font-medium text-neutral-200">{creator}</span>
            </p>
          )}
          {menu ? <div className="shrink-0">{menu}</div> : null}
        </div>
      )}
      <TelegramPostPreview
        channelTitle={
          named
            ? (owner?.name ?? "")
            : promo.telegramChannel?.title || tx("Telegram channel")
        }
        channelPhotoUrl={
          named ? owner?.photoUrl : promo.telegramChannel?.photoUrl
        }
        header={named ? header : undefined}
        {...previewPost}
        compact
      />
      {quickSendOpen ? (
        <PromoQuickSendModal
          promo={promo}
          onClose={() => setQuickSendOpen(false)}
        />
      ) : null}
    </article>
  );
}
