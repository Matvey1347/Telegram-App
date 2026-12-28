"use client";

import type { ComponentProps, Dispatch, SetStateAction } from "react";
import { BackgroundModalMount } from "@/providers/background-modal-provider";
import { useQuery } from "@tanstack/react-query";
import type {
  TelegramAdProduct,
} from "@telegram-system/shared";
import type {
  Account,
  TelegramChannel,
  TelegramChannelNetwork,
} from "@/lib/api";
import { telegramAdSalesApi } from "@/lib/api";
import {
  getTelegramChannelPosts,
  syncTelegramChannelPostMetrics,
} from "@/lib/api";
import { zonedDateTimeToUtc } from "@/lib/features/growth/telegram-ad-sales";
import { telegramAdSalesKeys } from "@/lib/features/growth/telegram-ad-sales-query";
import { AdSaleModal } from "./ad-sale-modal";
import type { AdSaleModalDraft } from "./ad-sale-modal-draft";
import type { AdSaleSeedSlot } from "./ad-sale-seed-slot";
import { useUiText } from "@/i18n/ui-text";

const ignoreMissing = (error: unknown) => {
  if ((error as { response?: { status?: number } }).response?.status !== 404) throw error;
};

/** A draft deleted on another device cannot be updated: what is on this screen is then saved as a new one. */
export async function saveSaleDraft(draft: Parameters<typeof telegramAdSalesApi.createDraft>[0], existingDraftId?: string) {
  if (existingDraftId) {
    try {
      return await telegramAdSalesApi.updateDraft(existingDraftId, draft);
    } catch (error) {
      ignoreMissing(error);
    }
  }
  return telegramAdSalesApi.createDraft(draft);
}

export function telegramMessageIdFromUrl(value?: string) {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    if (url.hostname.toLowerCase() !== "t.me") return undefined;
    const messageId = url.pathname.split("/").filter(Boolean).at(-1);
    return messageId && /^\d+$/.test(messageId) ? messageId : undefined;
  } catch {
    return undefined;
  }
}

export function AdSalesCheckoutDialogs({
  adSaleModalOpen,
  setAdSaleModalOpen,
  accounts,
  onLoadAccounts,
  channels,
  networks,
  productsByChannelId,
  settings,
  workspaceTimezone,
  adSaleSeedSlot,
  systemBotConnected,
  systemBotUsername,
  systemBotWorkspaceId,
  submitAdSale,
  submitting = false,
  initialAdvertiser,
  modalScope,
}: {
  adSaleModalOpen: boolean;
  setAdSaleModalOpen: Dispatch<SetStateAction<boolean>>;
  accounts: Account[];
  onLoadAccounts?: ComponentProps<typeof AdSaleModal>["onLoadAccounts"];
  channels: TelegramChannel[];
  networks: TelegramChannelNetwork[];
  productsByChannelId: Record<string, TelegramAdProduct[]>;
  settings: ComponentProps<typeof AdSaleModal>["defaultCurrency"] extends string
    ? { primaryCurrency?: string | null } | undefined
    : never;
  workspaceTimezone: string;
  adSaleSeedSlot: AdSaleSeedSlot | null;
  systemBotConnected?: boolean;
  systemBotUsername?: string | null;
  systemBotWorkspaceId?: string | null;
  submitAdSale: ComponentProps<typeof AdSaleModal>["onSubmit"];
  /** True while the sale is being created: shows the modal loader. */
  submitting?: boolean;
  initialAdvertiser?: ComponentProps<typeof AdSaleModal>["initialAdvertiser"];
  /** Keeps this window apart from another one mounted for the same client. */
  modalScope?: string;
}) {
  const tx = useUiText();
  const workspaceId = typeof window === "undefined" ? undefined : localStorage.getItem("selected-workspace-id") ?? undefined;
  const draftsQuery = useQuery({
    queryKey: telegramAdSalesKeys.drafts(),
    queryFn: telegramAdSalesApi.listDrafts,
    enabled: adSaleModalOpen,
    staleTime: 60_000,
  });
  return (
    <>
      <BackgroundModalMount
        id={`ad-sale:${typeof window === "undefined" ? "" : localStorage.getItem("selected-workspace-id") ?? ""}:${initialAdvertiser?.id ?? "new"}${modalScope ? `:${modalScope}` : ""}`}
        open={adSaleModalOpen}
        onClose={() => setAdSaleModalOpen(false)}
      >
      <AdSaleModal
        open={adSaleModalOpen}
        onClose={() => setAdSaleModalOpen(false)}
        accounts={accounts as Account[]}
        onLoadAccounts={onLoadAccounts}
        channels={channels}
        networks={networks}
        productsByChannelId={productsByChannelId}
        defaultCurrency={settings?.primaryCurrency || "USD"}
        workspaceTimezone={workspaceTimezone}
        initialChannelId={adSaleSeedSlot?.channelId ?? null}
        initialScheduledAt={adSaleSeedSlot?.scheduledAt ?? null}
        initialTime={adSaleSeedSlot?.time}
        initialInventoryOpportunityKey={
          adSaleSeedSlot?.inventoryOpportunityKey ?? null
        }
        initialAdvertiser={initialAdvertiser}
        systemBotConnected={systemBotConnected}
        systemBotUsername={systemBotUsername}
        systemBotWorkspaceId={systemBotWorkspaceId}
        savedDrafts={draftsQuery.data ?? []}
        onSaveDraft={async (draft: AdSaleModalDraft, existingDraftId) => {
          const title = draft.advertiserContact.trim() || tx("Unfinished ad sale");
          const saved = await saveSaleDraft({ title, payload: draft }, existingDraftId);
          await draftsQuery.refetch();
          return saved.id;
        }}
        onDeleteSavedDraft={async (draftId, workspaceId) => {
          // Deleted on another device already: nothing is left to delete.
          await telegramAdSalesApi.deleteDraft(draftId, workspaceId).catch(ignoreMissing);
          if (!workspaceId || localStorage.getItem("selected-workspace-id") === workspaceId) await draftsQuery.refetch();
        }}
        onLoadLeadPrice={(advertiserId, currency) =>
          telegramAdSalesApi.getAdvertiserLastLeadPrice(advertiserId, currency)
        }
        onSearchAdvertisers={(query) =>
          telegramAdSalesApi.searchAdvertisers({ q: query, limit: 20 }, workspaceId)
        }
        onRequestQuotePreview={(requests, signal) =>
          telegramAdSalesApi.previewQuotes({ requests }, signal, workspaceId)
        }
        onLoadPublishedPosts={async ({
          channelId,
          date,
          timezone,
          telegramPostUrl,
        }) => {
          const from = zonedDateTimeToUtc(
            date,
            "00:00:00",
            timezone,
          ).toISOString();
          const to = zonedDateTimeToUtc(
            date,
            "23:59:59",
            timezone,
          ).toISOString();
          const telegramMessageId = telegramMessageIdFromUrl(telegramPostUrl);
          const params = {
            page: 1,
            pageSize: 100,
            ...(telegramMessageId
              ? { search: telegramMessageId }
              : { from, to }),
          };
          let result = await getTelegramChannelPosts(channelId, params, true, workspaceId);
          const hasRequestedPost = () =>
            telegramMessageId
              ? result.items.some(
                  (post) =>
                    String(post.telegramMessageId) === telegramMessageId,
                )
              : result.items.length > 0;
          if (!hasRequestedPost() && telegramMessageId) {
            try {
              await syncTelegramChannelPostMetrics(
                channelId,
                {
                  messageIds: [telegramMessageId],
                },
                true,
                workspaceId,
              );
              result = await getTelegramChannelPosts(channelId, params, true, workspaceId);
            } catch {
              // Keep the locally stored history available if live Telegram
              // synchronization is unavailable for this connected account.
            }
          }
          const items = telegramMessageId
            ? result.items.filter(
                (post) => String(post.telegramMessageId) === telegramMessageId,
              )
            : result.items;
          return items.map((post) => ({
            id: post.id,
            title:
              post.text?.trim().split("\n").find(Boolean)?.slice(0, 90) ||
              tx("Telegram post"),
            publishedAt: post.postDate,
            telegramPostUrl: post.primaryTelegramMessageUrl ?? telegramPostUrl ?? null,
            viewsCount: post.viewsCount ?? null,
            reactionsCount: post.reactionsCount ?? null,
          }));
        }}
        onSubmit={submitAdSale}
        busy={submitting}
      />
      </BackgroundModalMount>
    </>
  );
}
