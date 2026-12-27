"use client";
import { moneyLabel } from "@/lib/features/finance/currency-label";
import { CurrencyAmountInput } from "@/components/ui/currency-amount-input";

import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { FilePenLine, MoreHorizontal, Settings2 } from "lucide-react";
import type { TelegramAdProduct } from "@telegram-system/shared";
import type { TelegramChannel } from "@/lib/api";
import {
  DateInput,
  FormField,
  Select,
  TimeInput,
} from "@/components/ui/primitives";
import { TelegramEntityAvatar } from "@/components/features/telegram/telegram/telegram-entity-avatar";
import {
  channelLocalTime,
  isValidZonedDateTimeInput,
  zonedDateTimeToUtc,
} from "@/lib/features/growth/telegram-ad-sales";
import { applyProductToPlacement } from "./ad-sale-placement-draft";
import type { PublishedPostOption, SalePlacementDraft } from "./ad-sale-types";
import { PlacementPostComposer } from "./placement-post/placement-post-composer";
import {
  promoContainsInviteToken,
  replacePromoTelegramLinksWithToken,
} from "../ad-campaigns/promo-invite-template";
import type { PlacementManagedPostDraft } from "./placement-post/placement-post-composer";
import { renderAdSaleInviteLink } from "./ad-sale-invite-template";
import { AdSalePlacementBotActions } from "./ad-sale-placement-bot-actions";
import { AdSalePostLinkReplacer } from "./ad-sale-post-link-replacer";
import { useUiText } from "@/i18n/ui-text";

export function AdSalePlacementCard({
  placement,
  channel,
  products,
  currency,
  priceLocked,
  showPricing,
  sharedPostActive,
  individualPostMode,
  postEnabled,
  isFirstPlacement,
  allDetailsOpen,
  systemBotConnected,
  systemBotUsername,
  workspaceId,
  publishedPosts,
  postsLoading,
  setPlacements,
  onLoadPublishedPosts,
  onManualPriceEdit,
}: {
  placement: SalePlacementDraft;
  channel?: TelegramChannel;
  products: TelegramAdProduct[];
  currency: string;
  priceLocked: boolean;
  showPricing: boolean;
  sharedPostActive: boolean;
  individualPostMode: boolean;
  postEnabled: boolean;
  isFirstPlacement: boolean;
  allDetailsOpen: boolean;
  systemBotConnected?: boolean;
  systemBotUsername?: string | null;
  workspaceId?: string | null;
  publishedPosts: PublishedPostOption[];
  postsLoading: boolean;
  setPlacements: Dispatch<SetStateAction<SalePlacementDraft[]>>;
  onLoadPublishedPosts: (
    telegramPostUrl?: string,
  ) => Promise<PublishedPostOption | null>;
  onManualPriceEdit: () => void;
}) {
  const tx = useUiText();
  const [menuOpen, setMenuOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [postOpenOverride, setPostOpenOverride] = useState<boolean | null>(
    null,
  );
  const [renderedAt] = useState(() => Date.now());
  const postOpen =
    postOpenOverride ?? (postEnabled && individualPostMode && isFirstPlacement);
  const setPostOpen = (next: boolean | ((current: boolean) => boolean)) => {
    setPostOpenOverride(typeof next === "function" ? next(postOpen) : next);
  };
  useEffect(() => {
    // Apply the parent "expand/collapse all" action to this row.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setDetailsOpen(allDetailsOpen);
  }, [allDetailsOpen]);
  const product = products.find((item) => item.id === placement.productId);
  const isPastPlacement =
    isValidZonedDateTimeInput(placement.date, placement.time) &&
    zonedDateTimeToUtc(
      placement.date,
      placement.time,
      placement.timezone,
    ).getTime() < renderedAt;
  const showPostComposer = isPastPlacement || postOpen;
  // The shared editor keeps a placeholder so one source post can serve every
  // channel. A placement preview must instead show the link it will publish.
  const placementPostPreview =
    placement.managedPostDraft &&
    promoContainsInviteToken(placement.managedPostDraft) &&
    placement.inviteLinkUrl?.trim()
      ? renderAdSaleInviteLink(
          placement.managedPostDraft,
          placement.inviteLinkUrl,
        )
      : placement.managedPostDraft;
  const update = (next: (item: SalePlacementDraft) => SalePlacementDraft) =>
    setPlacements((current) =>
      current.map((item) => (item.key === placement.key ? next(item) : item)),
    );
  const runMenuAction = (action: () => void) => {
    setMenuOpen(false);
    action();
  };

  return (
    <article className="rounded-lg border border-neutral-800 bg-neutral-950/70 p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <TelegramEntityAvatar
            imageUrl={channel?.photoUrl}
            alt={channel?.title ?? placement.channelId}
            kind="channel"
            size="xs"
          />
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-white">
              {channel?.title ?? placement.channelId}
            </p>
            <p className="truncate text-xs text-neutral-400">
              {placement.date} · {placement.time} · {product?.name ?? tx("Default")}
              {showPricing && placement.agreedPrice.trim() ? ` · ${moneyLabel(placement.agreedPrice, currency)}` : ""}
            </p>
          </div>
        </div>
        <div className="relative shrink-0">
          <button
            type="button"
            aria-label={tx("Actions for {name}", { name: channel?.title ?? placement.channelId })}
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((current) => !current)}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-neutral-400 hover:bg-neutral-800 hover:text-white"
          >
            <MoreHorizontal size={18} />
          </button>
          {menuOpen ? (
            <div className="absolute bottom-9 right-0 z-30 min-w-48 rounded-lg border border-neutral-700 bg-neutral-950 p-1 shadow-2xl">
              <MenuButton
                icon={Settings2}
                onClick={() =>
                  runMenuAction(() => setDetailsOpen((value) => !value))
                }
              >
                {detailsOpen
                  ? tx("Hide channel settings")
                  : tx("Edit channel settings")}
              </MenuButton>
              {postEnabled && !isPastPlacement ? (
                <MenuButton
                  icon={FilePenLine}
                  onClick={() =>
                    runMenuAction(() => setPostOpen((value) => !value))
                  }
                >
                  {postOpen
                    ? tx("Hide post")
                    : sharedPostActive
                      ? tx("Edit channel post")
                      : tx("Configurate post")}
                </MenuButton>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      {postEnabled && individualPostMode ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-expanded={postOpen}
            onClick={() => setPostOpen((value) => !value)}
            className="inline-flex h-8 items-center rounded-lg border border-neutral-700 bg-neutral-900 px-3 text-xs font-medium text-neutral-100 hover:bg-neutral-800"
          >
            {postOpen ? tx("Hide post editor") : tx("Edit post")}
          </button>
          <AdSalePlacementBotActions
            placementKey={placement.key}
            channelTitle={channel?.title ?? "channel"}
            workspaceId={workspaceId}
            systemBotUsername={systemBotUsername}
            systemBotConnected={systemBotConnected}
            draft={placementPostPreview}
            inviteLinkUrl={placement.inviteLinkUrl}
            onImported={(draft) => {
              update((item) => ({
                ...item,
                managedPostDraft: draft,
                telegramPostId: null,
              }));
              setPostOpen(true);
            }}
          />
        </div>
      ) : null}

      {detailsOpen ? (
        <div className="mt-3 grid gap-3 border-t border-neutral-800 pt-3 sm:grid-cols-2 xl:grid-cols-4">
          <FormField label={tx("Date")}>
            <DateInput
              value={placement.date}
              onChange={(event) =>
                update((item) => ({
                  ...item,
                  date: event.target.value,
                  inventoryOpportunityKey: null,
                  telegramPostId: null,
                }))
              }
            />
          </FormField>
          <FormField label={tx("Time")}>
            <TimeInput
              value={placement.time}
              onChange={(event) =>
                update((item) => ({ ...item, time: event.target.value, autoTime: null }))
              }
            />
          </FormField>
          <FormField label={tx("Format")}>
            <Select
              value={placement.productId}
              onChange={(event) => {
                const nextProduct = products.find(
                  (candidate) => candidate.id === event.target.value,
                );
                update((item) => applyProductToPlacement(item, nextProduct));
              }}
            >
              <option value="">{tx("Default")}</option>
              {products.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </Select>
          </FormField>
          {showPricing ? (
            <FormField label={tx("Price")}>
              <div className="space-y-1">
                <CurrencyAmountInput
                  currency={currency}
                  value={placement.agreedPrice}
                  inputMode="decimal"
                  aria-describedby={
                    priceLocked ? `${placement.key}-price-mode` : undefined
                  }
                  onChange={(event) => {
                    if (priceLocked) onManualPriceEdit();
                    update((item) => ({
                      ...item,
                      agreedPrice: event.target.value,
                      agreedPriceManuallyEdited: true,
                    }));
                  }}
                />
                {priceLocked ? (
                  <p
                    id={`${placement.key}-price-mode`}
                    className="text-xs text-neutral-500"
                  >
                    {tx("Editing this placement updates the sale total.")}
                  </p>
                ) : null}
                <p className="text-xs text-emerald-300">
                  {tx("Recommended:")}{" "}{moneyLabel(placement.recommendedPrice, currency)}
                </p>
              </div>
            </FormField>
          ) : null}
        </div>
      ) : null}

      {postEnabled && showPostComposer ? (
        <div className="mt-3 border-t border-neutral-800 pt-3">
          <PlacementPostComposer
            channelTitle={channel?.title ?? tx("Channel")}
            channelPhotoUrl={channel?.photoUrl}
            draft={placementPostPreview}
            existingPostId={placement.telegramPostId}
            publishedPosts={publishedPosts.map((post) => ({
              ...post,
              title: `${channelLocalTime(post.publishedAt, placement.timezone)} · ${post.title}`,
            }))}
            postsLoading={postsLoading}
            canCreate={!isPastPlacement}
            autoCreate={false}
            lockToDraft={sharedPostActive}
            mediaFooter={
              individualPostMode && placement.managedPostDraft ? (
                <AdSalePostLinkReplacer
                  draft={placementPostPreview ?? placement.managedPostDraft}
                  label={tx("Replace links for this channel")}
                  onReplace={(nextDraft) =>
                    update((item) => ({
                      ...item,
                      managedPostDraft: nextDraft,
                      inviteLinkUrl: "",
                      telegramPostId: null,
                    }))
                  }
                />
              ) : null
            }
            onLoadPublishedPosts={onLoadPublishedPosts}
            onChange={({ draft, telegramPostId, publishedAt }) =>
              update((item) => ({
                ...item,
                // Keep the shared template reusable after editing a rendered
                // preview; the per-channel link remains a placement setting.
                managedPostDraft:
                  draft && sharedPostActive
                    ? ({
                        ...draft,
                        ...replacePromoTelegramLinksWithToken(draft),
                      } as PlacementManagedPostDraft)
                    : (draft ?? null),
                telegramPostId: telegramPostId ?? null,
                time: publishedAt
                  ? channelLocalTime(publishedAt, item.timezone)
                  : item.time,
              }))
            }
          />
        </div>
      ) : null}

      {placement.conflict ? (
        <p className="mt-3 rounded-lg border border-rose-700 bg-rose-950/30 px-3 py-2 text-sm text-rose-200">
          {placement.conflict}
        </p>
      ) : null}
    </article>
  );
}

function MenuButton({
  children,
  icon: Icon,
  onClick,
}: {
  children: React.ReactNode;
  icon: typeof Settings2;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-left text-sm text-neutral-200 hover:bg-neutral-800 hover:text-white"
    >
      <Icon
        size={16}
        className="shrink-0 text-neutral-400"
        aria-hidden="true"
      />
      {children}
    </button>
  );
}
