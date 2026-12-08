"use client";

import { useState, type ComponentProps, type Dispatch, type SetStateAction } from "react";
import type { QueryClient } from "@tanstack/react-query";
import type {
  TelegramAdProduct,
  TelegramAdSale,
} from "@telegram-system/shared";
import type { Account, TelegramChannel } from "@/lib/api";
import {
  getAllTelegramChannelPosts,
  telegramAdSalesApi,
  telegramChannelsApi,
} from "@/lib/api";
import { telegramPostKeys } from "@/lib/query-keys";
import {
  invalidateTelegramAdSalesDerivedQueries,
  reconcileTelegramAdSaleCache,
} from "@/lib/features/growth/telegram-ad-sales-query";
import { useAppToast } from "@/providers/toast-provider";
import { ErrorState, Modal } from "@/components/ui/primitives";
import { useActiveApiRequestScope, apiRequestScopeKey } from "@/hooks/use-active-api-request-scope";
import type { ApiRequestScope } from "@/lib/http/api-client";
import { adSaleChanges, priceOnlyPlacementEdit, priceOnlyPlacementBatch, localSchedulePlacementEdit, nativeSchedulePlacementEdit } from "./ad-sales-placement-edit-command";
import { useAdSalesNativeReschedule } from "./use-ad-sales-native-reschedule";
import { AdSalesNativeRescheduleRecovery } from "./ad-sales-native-reschedule-recovery";
import { useAdSalesPlacementEditCommand } from "./use-ad-sales-placement-edit-command";
import { useScopedAdSaleDetail } from "./use-scoped-ad-sale-detail";
import { draftScheduleInput } from "./ad-sales-placement-draft-schedule-command";
import { useAdSalesPlacementDraftSchedule } from "./use-ad-sales-placement-draft-schedule";
import { AdSalesPlacementDraftScheduleRecovery } from "./ad-sales-placement-draft-schedule-recovery";
import { localEditInput } from "./ad-sales-local-edit-input";
import { useAdSalesLocalEdit } from "./use-ad-sales-local-edit";
import { AdSalesLocalEditRecovery } from "./ad-sales-local-edit-recovery";
import { useAdSalesPlacementPriceBatch } from "./use-ad-sales-placement-price-batch";
import { AdSalesPlacementPriceBatchRecovery } from "./ad-sales-placement-price-batch-recovery";
import { AdSalesPlacementEditRecovery } from "./ad-sales-placement-edit-recovery";
import { checkSavedNativePublication } from "./check-saved-native-publication";
import { pendingNativePublicationLineage } from "./ad-placement-lifecycle";
import { SaleDetailsModal } from "./ad-sales-sale-details-modal";

type PostEditorPlacement = { saleId: string; placementId: string };

type AdSalesSaleDetailsDialogProps = {
  selectedSale: TelegramAdSale | null;
  workspaceTimezone?: string;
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
};

export function AdSalesSaleDetailsDialog(props: AdSalesSaleDetailsDialogProps) {
  if (!props.selectedSaleId) return null;
  return <ScopedAdSalesSaleDetailsDialog {...props} saleId={props.selectedSaleId} />;
}

function ScopedAdSalesSaleDetailsDialog(props: AdSalesSaleDetailsDialogProps & { saleId: string }) {
  const scope = useActiveApiRequestScope();
  if (!scope) {
    return <Modal open title="Deal" size="xl" onClose={() => props.setSelectedSaleId(null)}><p role="status">Waiting for the active workspace and account…</p></Modal>;
  }
  return <BoundAdSalesSaleDetailsDialog key={JSON.stringify([apiRequestScopeKey(scope.workspaceId, scope.actorId), props.saleId])} {...props} scope={scope} saleId={props.saleId} />;
}

function BoundAdSalesSaleDetailsDialog({
  scope,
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
  saleId,
}: AdSalesSaleDetailsDialogProps & { scope: ApiRequestScope; saleId: string }) {
  const { startOperation } = useAppToast();
  const command = useAdSalesPlacementEditCommand(scope, saleId, queryClient);
  const draftSchedule = useAdSalesPlacementDraftSchedule(scope, saleId, queryClient);
  const priceBatch = useAdSalesPlacementPriceBatch(scope, saleId, queryClient, !command.pending && !command.storageUnavailable && !draftSchedule.pending && !draftSchedule.storageUnavailable);
  const earlierReady = !command.pending && !command.storageUnavailable && !draftSchedule.pending && !draftSchedule.storageUnavailable && !priceBatch.pending && !priceBatch.storageUnavailable;
  const notesEdit = useAdSalesLocalEdit(scope,saleId,queryClient,earlierReady);
  const detail = useScopedAdSaleDetail(scope, saleId, earlierReady && !notesEdit.pending && !notesEdit.storageUnavailable);
  const selectedSale = detail.isFetchedAfterMount && detail.isSuccess ? detail.data : null;
  const native = useAdSalesNativeReschedule(scope,saleId,queryClient,selectedSale,earlierReady && !notesEdit.pending && !notesEdit.storageUnavailable);
  const [nativeInput,setNativeInput] = useState<ReturnType<typeof nativeSchedulePlacementEdit>>(null);
  const [dismissedNative,setDismissedNative] = useState<string|null>(null);
  if (command.pending || command.storageUnavailable) {
    return <AdSalesPlacementEditRecovery command={command} onClose={() => setSelectedSaleId(null)} />;
  }
  if (draftSchedule.pending || draftSchedule.storageUnavailable) {
    return <AdSalesPlacementDraftScheduleRecovery command={draftSchedule} onClose={() => setSelectedSaleId(null)} />;
  }
  if (priceBatch.pending || priceBatch.storageUnavailable) {
    return <AdSalesPlacementPriceBatchRecovery command={priceBatch} channels={channels} onClose={() => setSelectedSaleId(null)} />;
  }
  if (notesEdit.pending || notesEdit.storageUnavailable) {
    return <AdSalesLocalEditRecovery command={notesEdit} onClose={() => setSelectedSaleId(null)} />;
  }
  if (native.blocked || nativeInput || (native.operation && native.operation.id!==dismissedNative)) {
    return <AdSalesNativeRescheduleRecovery job={native} timezone={workspaceTimezone ?? "UTC"} onClose={()=>setSelectedSaleId(null)} onReturn={()=>{setNativeInput(null);setDismissedNative(native.operation?.id??null);}} onRetry={nativeInput ? ()=>{void native.admit(nativeInput).catch(()=>undefined);} : undefined} />;
  }
  if (detail.isError) {
    return (
      <Modal open title="Deal" size="xl" onClose={() => setSelectedSaleId(null)}>
        <ErrorState text="Could not load this deal in the active account and workspace." onRetry={() => void detail.refetch()} />
      </Modal>
    );
  }
  // The caller's unscoped sale prop may still belong to the previous actor.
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
      onCheckNativePublication={(sale, placement) => {
        command.ensureReady();
        return checkSavedNativePublication(queryClient, scope, sale, placement);
      }}
      onCreatePayment={async (sale, payload) => {
        command.ensureReady();
        try {
          await telegramAdSalesApi.createPayment(sale.id, payload);
        } finally {
          await refreshSaleAfterMutation(
            sale.id,
            sale.placements.map((item) => item.telegramChannelId),
            true,
          ).catch(() => undefined);
        }
      }}
      onDeletePayment={async (sale, paymentId, options) => {
        command.ensureReady();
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
        command.ensureReady();
        const saleChanges = adSaleChanges(sale, draft);
        const hasSaleChanges = Object.keys(saleChanges).length > 0;
        const schedule = draftScheduleInput(sale, draft, hasSaleChanges);
        if (schedule && await draftSchedule.submitIfEnabled(schedule)) return false;
        const batch = priceOnlyPlacementBatch(sale, draft, hasSaleChanges);
        if (batch && await priceBatch.submitIfEnabled(batch)) return false;
        const notes = localEditInput(sale,draft,saleChanges);
        if (notes && await notesEdit.submitIfEnabled(notes)) return false;
        const nativeEdit = nativeSchedulePlacementEdit(sale,draft,hasSaleChanges);
        if (nativeEdit) {
          if (!native.ready || native.loading || native.readError || native.blocked) throw new Error("Check the saved publication schedule before rescheduling.");
          setNativeInput(nativeEdit);
          await native.admit(nativeEdit);
          return false;
        }
        const localEdit = localSchedulePlacementEdit(sale, draft, hasSaleChanges) ?? priceOnlyPlacementEdit(sale, draft, hasSaleChanges);
        if (localEdit) {
          await command.submit(localEdit);
          return false;
        }
        const operation = startOperation({
          id: `ad-sale-edit:${sale.id}`,
          title: "Saving deal changes",
          message: "Sending changes to the server…",
          current: 0,
          total: 1,
        });
        try {
          const updatedSale = await telegramAdSalesApi.saveSaleWorkflow(
            sale.id,
            {
              ...(Object.keys(saleChanges).length ? { sale: saleChanges } : {}),
              placements: draft.placements,
              payments: draft.payments,
            },
            (item, current, total) =>
              operation.update({
                message: item.message,
                current,
                total,
                details: `${item.completed.length} completed: ${
                  item.completed.length > 3
                    ? `… ${item.completed.slice(-3).join(" · ")}`
                    : item.completed.join(" · ")
                }. ${
                  item.remaining.length
                    ? `Remaining: ${item.remaining.slice(0, 3).join(" · ")}${item.remaining.length > 3 ? ` · +${item.remaining.length - 3} more` : ""}`
                    : "All steps complete."
                }${item.placementId ? ` · Placement ${item.placementId}` : ""}`,
              }),
          );
          reconcileTelegramAdSaleCache(queryClient, {
            type: "update",
            sale: updatedSale,
          });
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
            throw new Error("The server did not save the requested publication date or format.");
          }
          await invalidateTelegramAdSalesDerivedQueries(queryClient, {
            availability: true,
            analytics: true,
            finance: draft.payments.length > 0,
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
          operation.succeed({
            title: "Deal changes saved",
            message: "All placement, post, and payment changes are saved.",
          });
        } catch (error) {
          // A streaming workflow may have committed earlier operations before
          // failing or losing its connection. Reconcile authoritative reads,
          // not a stale optimistic draft. The editor retains its old version
          // and requires explicit reload before retrying.
          await refreshSaleAfterMutation(
            sale.id,
            sale.placements.map((item) => item.telegramChannelId),
            draft.payments.length > 0,
          ).catch(() => undefined);
          operation.fail({
            title: "Could not save deal changes",
            message:
              error instanceof Error ? error.message : "The save failed.",
          });
          throw error;
        }
      }}
      onUpdateSharedPost={async (sale, draft) => {
        command.ensureReady();
        const linkedPlacements = sale.placements.filter(
          (placement) => placement.managedPostId,
        );
        if (linkedPlacements.length !== sale.placements.length) {
          throw new Error(
            "Every placement must have a configured post before the shared post can be updated.",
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
        command.ensureReady();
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
        command.ensureReady();
        const placementId = placement?.id;
        const currentPlacement = selectedSale?.placements.find(item => item.id === placementId);
        if ((action === "publish" || action === "reconcile-published") &&
            (placement && pendingNativePublicationLineage(placement) || currentPlacement && pendingNativePublicationLineage(currentPlacement)))
          throw new Error("Use the original Telegram publication verification for this placement.");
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
            await telegramAdSalesApi.cancelPlacement(sale.id, placementId, {});
          } else {
            await telegramAdSalesApi.cancelSale(sale.id);
          }
        } else if (action === "delete-publications") {
          const operation = startOperation({
            id: `delete-sale-publications-${sale.id}`,
            title: "Deleting publications",
            message: "Preparing publication deletion…",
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
                message: `${result.deleted} deleted · ${result.failed} failed`,
                details: result.results
                  .filter((item) => !item.success)
                  .map((item) => item.message)
                  .join("\n"),
              });
            } else {
              operation.succeed({
                message: `${result.deleted} publication${
                  result.deleted === 1 ? "" : "s"
                } deleted`,
              });
            }
          } catch (error) {
            operation.fail({
              message:
                error instanceof Error
                  ? error.message
                  : "Could not delete publications",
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
            `Post ${post.telegramMessageId}`,
          publishedAt: post.postDate,
        }));
      }}
    />
  );
}
