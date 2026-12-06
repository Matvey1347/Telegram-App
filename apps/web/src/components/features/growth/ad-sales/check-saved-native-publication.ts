import type { QueryClient } from "@tanstack/react-query";
import type {
  TelegramAdSale,
  TelegramAdSalePlacement,
  TelegramAdSalePlacementNativePublicationProof,
} from "@telegram-system/shared";
import { telegramAdSalesApi } from "@/lib/api";
import {
  assertActiveRequestScope,
  type ApiRequestScope,
} from "@/lib/http/api-client";
import {
  invalidateTelegramAdSalesDerivedQueries,
  telegramAdSalesKeys,
} from "@/lib/features/growth/telegram-ad-sales-query";
import { telegramPostKeys } from "@/lib/query-keys";
import { canCheckNativePublication } from "./ad-placement-lifecycle";
import {
  readScopedAdSale,
  reconcileScopedAdSale,
} from "./use-scoped-ad-sale-detail";

export type NativePublicationCheckResult =
  | "refreshed"
  | "verified-refresh-required";

function assertProof(
  proof: TelegramAdSalePlacementNativePublicationProof,
  placement: TelegramAdSalePlacement,
) {
  const published = Date.parse(proof.publishedAt);
  const verified = Date.parse(proof.verifiedAt);
  if (
    !proof.operationId ||
    proof.managedPostId !== placement.managedPostId ||
    !Number.isFinite(published) ||
    !Number.isFinite(verified) ||
    verified < published ||
    published < Math.floor(Date.parse(placement.scheduledAt) / 1_000) * 1_000 ||
    !Array.isArray(proof.messageIds) ||
    !proof.messageIds.length ||
    proof.messageIds.some(
      (id) => typeof id !== "string" || !/^[1-9]\d*$/.test(id),
    ) ||
    new Set(proof.messageIds).size !== proof.messageIds.length
  )
    throw new Error(
      "Telegram publication proof could not be verified for this placement.",
    );
}

/** Explicit positive check of the saved placement; never a publish or delete command. */
export async function checkSavedNativePublication(
  client: QueryClient,
  scope: ApiRequestScope,
  sale: TelegramAdSale,
  placement: TelegramAdSalePlacement,
): Promise<NativePublicationCheckResult> {
  assertActiveRequestScope(scope);
  if (
    sale.workspaceId !== scope.workspaceId ||
    placement.workspaceId !== scope.workspaceId ||
    placement.telegramAdSaleId !== sale.id ||
    !canCheckNativePublication(placement, Date.now())
  )
    throw new Error(
      "This saved placement is not available for publication verification.",
    );
  const proof = await telegramAdSalesApi.checkNativePlacementPublication(
    scope,
    sale.id,
    placement.id,
  );
  assertActiveRequestScope(scope);
  assertProof(proof, placement);
  try {
    await Promise.all([
      client.cancelQueries({
        queryKey: telegramAdSalesKeys.scopedDetail(
          scope.workspaceId,
          scope.actorId,
          sale.id,
        ),
        exact: true,
      }),
      client.cancelQueries({
        queryKey: telegramAdSalesKeys.detail(sale.id),
        exact: true,
      }),
    ]);
    assertActiveRequestScope(scope);
    const fresh = await readScopedAdSale(scope, sale.id);
    reconcileScopedAdSale(client, scope, fresh);
    await Promise.all([
      invalidateTelegramAdSalesDerivedQueries(client, {
        analytics: true,
        recognition: true,
        availability: true,
        managedPosts: true,
        publicationCalendar: true,
        channelSummaries: true,
        channelIds: [placement.telegramChannelId],
      }),
      client.invalidateQueries({
        queryKey: telegramPostKeys.managedDetail(
          placement.telegramChannelId,
          proof.managedPostId,
        ),
        exact: true,
      }),
    ]);
    assertActiveRequestScope(scope);
    const saved = fresh.placements.find((item) => item.id === placement.id);
    if (
      saved?.managedPostId === proof.managedPostId &&
      Date.parse(
        saved.managedPost?.nativeSchedulePublicationVerifiedAt ?? "",
      ) === Date.parse(proof.verifiedAt) &&
      Date.parse(saved.publishedAt ?? "") === Date.parse(proof.publishedAt)
    )
      return "refreshed";
  } catch {
    // A positive server proof is not a successful fresh deal read. Never
    // project it over the frozen editor or another account's cache.
    assertActiveRequestScope(scope);
  }
  return "verified-refresh-required";
}
