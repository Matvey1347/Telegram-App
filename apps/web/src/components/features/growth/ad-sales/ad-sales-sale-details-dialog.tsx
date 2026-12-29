"use client";

import type { ComponentProps, Dispatch, SetStateAction } from "react";
import type { QueryClient } from "@tanstack/react-query";
import type {
  TelegramAdProduct,
  TelegramAdSale,
} from "@telegram-system/shared";
import { AD_FORMAT_SAVED_TIME_KEPT, AD_POST_MOVE_TOO_CLOSE } from "@telegram-system/shared";
import type { Account, TelegramChannel } from "@/lib/api";
import {
  getAllTelegramChannelPosts,
  telegramAdSalesApi,
  telegramChannelsApi,
} from "@/lib/api";
import { apiErrorMessage } from "@/lib/http/api-client";
import { telegramPostKeys } from "@/lib/query-keys";
import {
  invalidateTelegramAdSalesDerivedQueries,
  invalidateTelegramAdSaleReads,
  reconcileTelegramAdSaleCache,
} from "@/lib/features/growth/telegram-ad-sales-query";
import { useIsV2 } from "@/components/layout/v2/section-tabs";
import { useAppToast } from "@/providers/toast-provider";
import { useDealText } from "../use-deal-text";
import { hasLivePlacementPost } from "./ad-placement-lifecycle";
import { savedBuyer } from "./ad-sale-buyer";
import { SaleDetailsModal, SavedInPartError, SaveRefusedError } from "./ad-sales-sale-details-modal";

type PostEditorPlacement = { saleId: string; placementId: string };

export function AdSalesSaleDetailsDialog({
  selectedSale,
  selectedSaleId,
  setSelectedSaleId,
  accounts,
  channels,
  productsByChannelId,
  settings,
  rates,
  systemBotConnected,
  systemBotUsername,
  systemBotWorkspaceId,
  queryClient,
  setPostEditorPlacement,
  setPostTitle,
  setPostText,
  setPostImages,
  refreshSaleAfterMutation,
  workspaceTimezone,
  onPayLeads,
  onDeleteSale,
}: {
  selectedSale: TelegramAdSale | null;
  workspaceTimezone?: string;
  /** The page's «Leads paid» window; without it the deal records its own payment. */
  onPayLeads?: () => void;
  onDeleteSale?: (sale: Pick<TelegramAdSale, "id">) => Promise<void>;
  selectedSaleId: string | null;
  setSelectedSaleId: Dispatch<SetStateAction<string | null>>;
  accounts: Account[];
  channels: TelegramChannel[];
  productsByChannelId: Record<string, TelegramAdProduct[]>;
  settings: ComponentProps<typeof SaleDetailsModal>["settings"];
  rates: ComponentProps<typeof SaleDetailsModal>["rates"];
  systemBotConnected?: boolean;
  systemBotUsername?: string | null;
  systemBotWorkspaceId?: string | null;
  queryClient: QueryClient;
  setPostEditorPlacement: Dispatch<SetStateAction<PostEditorPlacement | null>>;
  setPostTitle: Dispatch<SetStateAction<string>>;
  setPostText: Dispatch<SetStateAction<string>>;
  setPostImages: Dispatch<SetStateAction<string>>;
  refreshSaleAfterMutation: (
    saleId: string,
    channelIds: string[],
    finance?: boolean,
  ) => Promise<void>;
}) {
  const { t } = useDealText();
  const { startOperation, pushToast } = useAppToast();
  const v2 = useIsV2();
  return (
    <SaleDetailsModal
      sale={selectedSale}
      workspaceTimezone={workspaceTimezone}
      open={Boolean(selectedSaleId)}
      loading={Boolean(selectedSaleId) && !selectedSale}
      onClose={() => setSelectedSaleId(null)}
      accounts={accounts as Account[]}
      channels={channels}
      productsByChannelId={productsByChannelId}
      settings={settings}
      rates={rates}
      systemBotConnected={systemBotConnected}
      systemBotUsername={systemBotUsername}
      systemBotWorkspaceId={systemBotWorkspaceId}
      onSearchAdvertisers={(query) =>
        telegramAdSalesApi.searchAdvertisers({ q: query, limit: 20 })
      }
      onLoadLeadPrice={(advertiserId, currency) =>
        telegramAdSalesApi.getAdvertiserLastLeadPrice(advertiserId, currency)
      }
      onDeleteSale={onDeleteSale}
      onPayLeads={onPayLeads && (() => {
        setSelectedSaleId(null);
        onPayLeads();
      })}
      onCreatePayment={async (sale, payload) => {
        try {
          await telegramAdSalesApi.createPayment(sale.id, payload, v2);
          if (v2) pushToast(t("dealCard.pay.recorded"), "success");
        } catch (error) {
          // The v2 form shows the server's reason itself; whether the money may be recorded is told by the answer behind it.
          throw v2 ? new Error(apiErrorMessage(error), { cause: error }) : error;
        } finally {
          await refreshSaleAfterMutation(
            sale.id,
            sale.placements.map((item) => item.telegramChannelId),
            true,
          ).catch(() => undefined);
        }
      }}
      onChangeCurrency={async (sale, payload) => {
        try {
          await telegramAdSalesApi.changeSaleCurrency(sale.id, payload);
        } catch (error) {
          // The confirmation shows the server's reason and what to do by hand.
          throw new Error(apiErrorMessage(error));
        } finally {
          await refreshSaleAfterMutation(
            sale.id,
            sale.placements.map((item) => item.telegramChannelId),
            true,
          ).catch(() => undefined);
        }
      }}
      onDeletePayment={async (sale, paymentId, options) => {
        try {
          await telegramAdSalesApi.deletePayment(sale.id, paymentId, options);
        } finally {
          await refreshSaleAfterMutation(
            sale.id,
            sale.placements.map((item) => item.telegramChannelId),
            true,
          ).catch(() => undefined);
        }
      }}
      onSave={async (sale, draft) => {
        const buyerChanged = draft.buyerContact !== savedBuyer(sale, v2) || draft.advertiserId !== sale.advertiserId;
        const saleChanges = {
          // Free deal also zeroes the external agreed amount, which feeds the deal total.
          ...(draft.freeDeal ? { externalAgreedAmount: 0 } : {}),
          ...(draft.expectedAccountId === undefined || draft.expectedAccountId === (sale.expectedAccountId ?? null) ? {} : { expectedAccountId: draft.expectedAccountId }),
          ...(draft.returnType === (sale.returnType ?? "UNSPECIFIED") ? {} : { returnType: draft.returnType }),
          ...(draft.returnComment === (sale.returnComment ?? null) ? {} : { returnComment: draft.returnComment }),
          ...(draft.origin !== sale.origin
            ? { origin: draft.origin }
            : {}),
          ...(draft.sellerMemberId !== (sale.sellerMemberId ?? sale.assignedMemberId)
            ? { sellerMemberId: draft.sellerMemberId }
            : {}),
          ...(buyerChanged
            ? {
                advertiserId: null,
                advertiserName: draft.client?.name ||
                  draft.buyerContact.replace(/^@/, "") || (v2 ? "Direct sale" : "Advertiser"),
                advertiserContact: draft.buyerContact || null,
                advertiserTelegram: draft.client ? draft.client.telegram
                  : draft.buyerContact.startsWith("@") ? draft.buyerContact : null,
              }
            : {}),
          ...(draft.advertiserId &&
          draft.advertiserId !== sale.advertiserId
            ? { advertiserId: draft.advertiserId }
            : {}),
        };
        // No loading toast: the modal shows its own body loader while this runs.
        try {
          const workflow = () => telegramAdSalesApi.saveSaleWorkflow(
            sale.id,
            {
              ...(Object.keys(saleChanges).length ? { sale: saleChanges } : {}),
              placements: draft.placements,
              payments: draft.payments,
            },
            () => undefined,
          );
          const pricingOnly = draft.pricing && !Object.keys(saleChanges).length && !draft.placements.length;
          const updatedSale = pricingOnly ? sale : await workflow();
          const datesSaved = draft.placements.every((requested) =>
            updatedSale.placements.some(
              (saved) =>
                saved.id === requested.id &&
                Date.parse(saved.scheduledAt) === Date.parse(requested.scheduledAt) &&
                (requested.telegramAdProductId === undefined ||
                  saved.telegramAdProductId === requested.telegramAdProductId),
            ),
          );
          if (!datesSaved) {
            throw new SaveRefusedError(t("dealCard.error.notSaved"));
          }
          if (draft.pricing) {
            await telegramAdSalesApi.convertDeal(sale.id, draft.pricing);
            // Conversion returns only pricing. Refresh active reads with their own display currency.
            await invalidateTelegramAdSaleReads(queryClient, { saleId: sale.id, lists: true });
          } else {
            reconcileTelegramAdSaleCache(queryClient, { type: "update", sale: updatedSale });
          }
          await invalidateTelegramAdSalesDerivedQueries(queryClient, {
            availability: true,
            analytics: true,
            finance: Boolean(draft.pricing) || draft.payments.length > 0,
            recognition: true,
            dashboard: true,
            managedPosts: true,
            crmContacts: true,
            channelSummaries: true,
            publicationCalendar: true,
            channelIds: updatedSale.placements.map(
              (placement) => placement.telegramChannelId,
            ),
          });
        } catch (error) {
          // A streaming workflow may have committed earlier operations before
          // failing or losing its connection. Reconcile authoritative reads,
          // not a stale optimistic draft. The editor retains its old version
          // and requires explicit reload before retrying.
          await refreshSaleAfterMutation(
            sale.id,
            sale.placements.map((item) => item.telegramChannelId),
            Boolean(draft.pricing) || draft.payments.length > 0,
          ).catch(() => undefined);
          const refused = error as { code?: string; params?: { reason?: unknown; placementId?: unknown } } | null;
          if (refused?.code === AD_FORMAT_SAVED_TIME_KEPT) throw new SavedInPartError(t("dealCard.error.formatSavedTimeKept", { reason: String(refused.params?.reason ?? "") }), String(refused.params?.placementId ?? ""));
          if (refused?.code === AD_POST_MOVE_TOO_CLOSE) throw new SaveRefusedError(t("dealCard.error.moveTooClose"));
          throw error;
        }
      }}
      onUpdateSharedPost={async (sale, draft) => {
        const linkedPlacements = sale.placements.filter(
          (placement) => placement.managedPostId,
        );
        if (linkedPlacements.length !== sale.placements.length) {
          throw new Error(
            t("dealCard.error.sharedMissing"),
          );
        }
        await Promise.all(
          linkedPlacements.map((placement, index) =>
            telegramChannelsApi.updateManagedPost(
              placement.telegramChannelId,
              placement.managedPostId!,
              {
                title: draft.title,
                text: draft.text,
                imageUrls: draft.imageUrls,
                mediaItems: draft.mediaItems,
                buttonRows: draft.buttonRows,
                inPlaceOnly: true,
              },
              index > 0,
            ),
          ),
        );
        await Promise.all([
          refreshSaleAfterMutation(
            sale.id,
            linkedPlacements.map((placement) => placement.telegramChannelId),
          ),
          ...linkedPlacements.map((placement) =>
            queryClient.invalidateQueries({
              queryKey: telegramPostKeys.managedLists(
                placement.telegramChannelId,
              ),
            }),
          ),
        ]);
      }}
      onRecreateSharedPostViaBot={async (sale) => {
        await telegramAdSalesApi.recreateScheduledPostsViaBot(sale.id);
        await Promise.all([
          refreshSaleAfterMutation(
            sale.id,
            sale.placements.map((placement) => placement.telegramChannelId),
          ),
          ...sale.placements.map((placement) =>
            queryClient.invalidateQueries({
              queryKey: telegramPostKeys.managedLists(
                placement.telegramChannelId,
              ),
            }),
          ),
        ]);
      }}
      onAction={async (sale, action, placement) => {
        const placementId = placement?.id;
        if (action === "confirm") {
          await telegramAdSalesApi.confirmSale(sale.id);
        } else if (action === "reserve") {
          await telegramAdSalesApi.reserveSale(sale.id, {
            placements: sale.placements.map((item) => ({
              placementId: item.id,
              scheduledAt: item.scheduledAt,
            })),
          });
        } else if (action === "cancel") {
          if (placementId) {
            const channelIds = sale.placements.map((item) => item.telegramChannelId);
            let refused = "";
            try {
              // The server takes the waiting post off with the placement, so it must be the post that was on screen.
              const fresh = (await telegramAdSalesApi.getSale(sale.id)).placements.find((item) => item.id === placementId);
              if (!fresh || (fresh.managedPostId ?? null) !== (placement.managedPostId ?? null)) refused = t("dealCard.error.stalePublications");
              else if (hasLivePlacementPost(fresh)) refused = t("dealCard.placement.cancelPosted");
              if (refused) throw new Error(refused);
              await telegramAdSalesApi.cancelPlacement(sale.id, placementId, {}, true);
              pushToast(t("dealCard.placement.cancelled"), "success");
            } catch (error) {
              await refreshSaleAfterMutation(sale.id, channelIds).catch(() => undefined);
              throw new Error(refused || apiErrorMessage(error));
            } finally {
              void queryClient.invalidateQueries({ queryKey: telegramPostKeys.managedLists(placement.telegramChannelId) });
            }
          } else {
            await telegramAdSalesApi.cancelSale(sale.id);
          }
        } else if (action === "delete-publications") {
          const operation = startOperation({
            id: `delete-sale-publications-${sale.id}`,
            title: t("dealCard.publications.title"),
            message: t("dealCard.publications.preparing"),
          });
          try {
            const result = await telegramAdSalesApi.cancelSalePublications(
              sale.id,
              (item, current, total) =>
                operation.update({
                  message: item.message,
                  current,
                  total,
                  details: item.state === "FAILED" ? item.message : undefined,
                }),
            );
            if (result.failed) {
              operation.fail({
                message: t("dealCard.publications.partial", { deleted: result.deleted, failed: result.failed }),
                details: result.results
                  .filter((item) => !item.success)
                  .map((item) => item.message)
                  .join("\n"),
              });
            } else {
              operation.succeed({
                message: t(result.deleted === 1 ? "dealCard.publications.doneOne" : "dealCard.publications.doneMany", { count: result.deleted }),
              });
            }
          } catch (error) {
            operation.fail({
              message:
                error instanceof Error
                  ? error.message
                  : t("dealCard.publications.error"),
            });
            throw error;
          }
        } else if (action === "create-post" && placementId) {
          setPostEditorPlacement({ saleId: sale.id, placementId });
          setPostTitle(sale.title || sale.advertiserName);
          setPostText("");
          setPostImages("");
          return;
        } else if (action === "schedule" && placementId) {
          await telegramAdSalesApi.schedulePlacement(sale.id, placementId, {});
        } else if (action === "publish" && placementId) {
          await telegramAdSalesApi.publishPlacement(sale.id, placementId, {});
        } else if (action === "reconcile-published" && placementId) {
          await telegramAdSalesApi.reconcilePublishedPlacement(sale.id, placementId);
        } else if (action === "reschedule" && placementId) {
          await telegramAdSalesApi.reschedulePlacement(sale.id, placementId, {
            scheduledAt: placement.scheduledAt,
          });
        } else if (action === "complete-permanent" && placementId) {
          await telegramAdSalesApi.completePermanentPlacement(
            sale.id,
            placementId,
            {},
          );
        }
        await refreshSaleAfterMutation(
          sale.id,
          sale.placements.map((item) => item.telegramChannelId),
        );
      }}
      onLoadPlacementPosts={async (placement) => {
        const posts = await getAllTelegramChannelPosts(
          placement.telegramChannelId,
        );
        return posts.map((post) => ({
          id: post.id,
          title:
            post.text?.trim().split("\n").find(Boolean)?.slice(0, 90) ||
            t("dealCard.postFallback", { id: post.telegramMessageId }),
          publishedAt: post.postDate,
        }));
      }}
    />
  );
}
