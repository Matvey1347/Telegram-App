"use client";

import { useLayoutEffect, useRef, useState, type ComponentProps, type Dispatch, type SetStateAction } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { History } from "lucide-react";
import type {
  TelegramAdAvailabilitySlot,
  TelegramAdProduct,
  TelegramAdSaleCheckoutOperation,
  TelegramAdSaleCheckoutRequest,
} from "@telegram-system/shared";
import { Button } from "@/components/ui/primitives";
import type {
  Account,
  TelegramChannel,
  TelegramChannelNetwork,
} from "@/lib/api";
import { accountApi, telegramAdSalesApi } from "@/lib/api";
import {
  getTelegramChannelPosts,
  syncTelegramChannelPostMetrics,
} from "@/lib/api";
import { zonedDateTimeToUtc } from "@/lib/features/growth/telegram-ad-sales";
import {
  invalidateTelegramAdSaleReads,
  invalidateTelegramAdSalesDerivedQueries,
  telegramAdSalesKeys,
} from "@/lib/features/growth/telegram-ad-sales-query";
import { accountKeys } from "@/lib/query-keys";
import type { ApiRequestScope } from "@/lib/http/api-client";
import { useAppShellWorkspace } from "@/providers/app-shell-workspace";
import { useI18n } from "@/providers/i18n-provider";
import { AdSaleModal } from "./ad-sale-modal";
import type { AdSaleModalDraft } from "./ad-sale-modal-draft";
import { adSaleCheckoutCommandId, adSaleCheckoutRequest } from "./ad-sale-checkout-request";
import { AdSaleCheckoutStatusDialog } from "./ad-sale-checkout-status-dialog";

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
  onCheckoutAccepted,
  initialAdvertiser,
}: {
  adSaleModalOpen: boolean;
  setAdSaleModalOpen: Dispatch<SetStateAction<boolean>>;
  accounts: Account[];
  channels: TelegramChannel[];
  networks: TelegramChannelNetwork[];
  productsByChannelId: Record<string, TelegramAdProduct[]>;
  settings: ComponentProps<typeof AdSaleModal>["defaultCurrency"] extends string
    ? { primaryCurrency?: string | null } | undefined
    : never;
  workspaceTimezone: string;
  adSaleSeedSlot: TelegramAdAvailabilitySlot | null;
  systemBotConnected?: boolean;
  systemBotUsername?: string | null;
  systemBotWorkspaceId?: string | null;
  submitAdSale: (
    payload: Parameters<ComponentProps<typeof AdSaleModal>["onSubmit"]>[0],
    checkout: TelegramAdSaleCheckoutRequest,
    scope: ApiRequestScope,
  ) => ReturnType<ComponentProps<typeof AdSaleModal>["onSubmit"]>;
  onCheckoutAccepted?: (channelIds: string[]) => void;
  initialAdvertiser?: ComponentProps<typeof AdSaleModal>["initialAdvertiser"];
}) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const workspaceId = useAppShellWorkspace()?.workspaceId ?? "";
  const account = useQuery({ queryKey: accountKeys.shell(), queryFn: accountApi.shell, enabled: false });
  const actorId = account.data?.id ?? "";
  const ready = Boolean(workspaceId && actorId);
  const scopeId = JSON.stringify([workspaceId, actorId]);
  const activeForm = useRef({ scopeId, open: adSaleModalOpen });
  useLayoutEffect(() => {
    activeForm.current = { scopeId, open: adSaleModalOpen };
    return () => { activeForm.current = { scopeId: "", open: false }; };
  }, [scopeId, adSaleModalOpen]);
  const [history, setHistory] = useState<{ scopeId: string; operationId?: string }>();
  const [admittingScope, setAdmittingScope] = useState<string>();
  const admissionInFlight = useRef<{ scopeId: string; result: Promise<{ operation: TelegramAdSaleCheckoutOperation }> } | null>(null);
  const fallbackKey = useRef<{ scopeId: string; value: string } | null>(null);
  const historyOpen = Boolean(ready && history?.scopeId === scopeId);
  const draftsQuery = useQuery({
    queryKey: telegramAdSalesKeys.drafts(),
    queryFn: telegramAdSalesApi.listDrafts,
    enabled: adSaleModalOpen,
    staleTime: 60_000,
  });

  const submit: ComponentProps<typeof AdSaleModal>["onSubmit"] = async (payload) => {
    const managedDraft = payload.placements.some((placement) => placement.managedPostDraft);
    if (!ready || (managedDraft && !payload.checkoutDraft))
      throw new Error(t("adSales.checkout.scopeRequired"));
    if (admissionInFlight.current?.scopeId === scopeId) return admissionInFlight.current.result;
    if (!payload.checkoutDraft && fallbackKey.current?.scopeId !== scopeId)
      fallbackKey.current = { scopeId, value: crypto.randomUUID() };
    const commandId = payload.checkoutDraft
      ? adSaleCheckoutCommandId(payload.checkoutDraft)
      : Promise.resolve(fallbackKey.current!.value);
    // Both endpoints share the financial key. Removing the post after a lost
    // response must not turn its existing payment into a second checkout.
    if (!managedDraft) {
      const requestKey = await commandId;
      const result = await submitAdSale(payload, adSaleCheckoutRequest(payload, requestKey), { workspaceId, actorId });
      if (!result.conflicts?.length && fallbackKey.current?.value === requestKey)
        fallbackKey.current = null;
      return result;
    }
    const result = (async () => {
      const clientCommandId = await commandId;
      const operation = await telegramAdSalesApi.admitCheckoutOperation(
        { workspaceId, actorId },
        { clientCommandId, checkout: adSaleCheckoutRequest(payload, clientCommandId) },
      );
      if (activeForm.current.scopeId !== scopeId) throw new Error(t("adSales.checkout.scopeRequired"));
      const listKey = telegramAdSalesKeys.checkoutOperations(workspaceId, actorId);
      await queryClient.cancelQueries({ queryKey: listKey });
      if (activeForm.current.scopeId !== scopeId) throw new Error(t("adSales.checkout.scopeRequired"));
      queryClient.setQueryData<TelegramAdSaleCheckoutOperation[]>(listKey, (previous) =>
        [operation, ...(previous ?? []).filter(({ id }) => id !== operation.id)].slice(0, 20),
      );
      const channelIds = [...new Set(payload.placements.map(({ channelId }) => channelId))];
      const scheduledChannels = operation.stages
        .filter(({ status }) => status === "SCHEDULED")
        .map(({ channelId }) => channelId);
      void Promise.allSettled([
        invalidateTelegramAdSaleReads(queryClient, { saleId: operation.saleId, lists: true }),
        invalidateTelegramAdSalesDerivedQueries(queryClient, {
          finance: !payload.financeSkipped,
          recognition: !payload.financeSkipped,
          availability: true,
          analytics: true,
          crmContacts: true,
          publicationCalendar: scheduledChannels.length > 0,
          managedPosts: scheduledChannels.length > 0,
          channelSummaries: scheduledChannels.length > 0,
          channelIds: scheduledChannels,
        }),
      ]);
      if (activeForm.current.open) {
        setHistory({ scopeId, operationId: operation.id });
        onCheckoutAccepted?.(channelIds);
      }
      return { operation };
    })();
    admissionInFlight.current = { scopeId, result };
    setAdmittingScope(scopeId);
    try {
      return await result;
    } finally {
      if (admissionInFlight.current?.result === result) {
        admissionInFlight.current = null;
        setAdmittingScope(undefined);
      }
    }
  };

  return (
    <>
      <AdSaleModal
        key={`form:${scopeId}`}
        open={adSaleModalOpen && !historyOpen}
        onClose={() => setAdSaleModalOpen(false)}
        busy={admittingScope === scopeId}
        headerAction={
          <Button
            type="button"
            variant="secondary"
            disabled={!ready || admittingScope === scopeId}
            onClick={() => {
              setAdSaleModalOpen(false);
              setHistory({ scopeId });
            }}
          >
            <History size={16} aria-hidden="true" />
            {t("adSales.checkout.history")}
          </Button>
        }
        accounts={accounts as Account[]}
        channels={channels}
        networks={networks}
        productsByChannelId={productsByChannelId}
        defaultCurrency={settings?.primaryCurrency || "USD"}
        workspaceTimezone={workspaceTimezone}
        initialChannelId={adSaleSeedSlot?.channelId ?? null}
        initialScheduledAt={adSaleSeedSlot?.scheduledAt ?? null}
        initialInventoryOpportunityKey={
          adSaleSeedSlot?.inventoryOpportunityKey ?? null
        }
        initialAdvertiser={initialAdvertiser}
        systemBotConnected={systemBotConnected}
        systemBotUsername={systemBotUsername}
        systemBotWorkspaceId={systemBotWorkspaceId}
        savedDrafts={draftsQuery.data ?? []}
        onSaveDraft={async (draft: AdSaleModalDraft, existingDraftId) => {
          const title = draft.advertiserContact.trim() || "Unfinished ad sale";
          const saved = existingDraftId
            ? await telegramAdSalesApi.updateDraft(existingDraftId, {
                title,
                payload: draft,
              })
            : await telegramAdSalesApi.createDraft({ title, payload: draft });
          await draftsQuery.refetch();
          return saved.id;
        }}
        onDeleteSavedDraft={async (draftId) => {
          await telegramAdSalesApi.deleteDraft(draftId);
          await draftsQuery.refetch();
        }}
        onSearchAdvertisers={(query) =>
          telegramAdSalesApi.searchAdvertisers({ q: query, limit: 20 })
        }
        onRequestQuotePreview={(requests, signal) =>
          telegramAdSalesApi.previewQuotes({ requests }, signal)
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
          let result = await getTelegramChannelPosts(channelId, params, true);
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
              );
              result = await getTelegramChannelPosts(channelId, params, true);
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
              "Telegram post",
            publishedAt: post.postDate,
            telegramPostUrl: post.primaryTelegramMessageUrl ?? telegramPostUrl ?? null,
            viewsCount: post.viewsCount ?? null,
            reactionsCount: post.reactionsCount ?? null,
          }));
        }}
        onSubmit={submit}
      />
      <AdSaleCheckoutStatusDialog
        key={`status:${scopeId}`}
        open={historyOpen}
        scope={{ workspaceId, actorId }}
        initialOperationId={historyOpen ? history?.operationId : undefined}
        channels={channels}
        workspaceTimezone={workspaceTimezone}
        onClose={() => setHistory(undefined)}
        onSettled={(operation) => {
          const scheduled = operation.stages.filter(({ status }) => status === "SCHEDULED");
          if (!scheduled.length || activeForm.current.scopeId !== scopeId) return;
          void Promise.allSettled([
            invalidateTelegramAdSaleReads(queryClient, { saleId: operation.saleId, lists: true }),
            invalidateTelegramAdSalesDerivedQueries(queryClient, {
              publicationCalendar: true,
              managedPosts: true,
              channelSummaries: true,
              channelIds: [...new Set(scheduled.map(({ channelId }) => channelId))],
            }),
          ]);
        }}
      />
    </>
  );
}
