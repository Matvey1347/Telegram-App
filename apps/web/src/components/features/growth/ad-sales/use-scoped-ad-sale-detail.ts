"use client";

import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { TelegramAdSale } from "@telegram-system/shared";
import { telegramAdSalesApi } from "@/lib/api";
import { assertActiveRequestScope, type ApiRequestScope } from "@/lib/http/api-client";
import { reconcileTelegramAdSaleCache, telegramAdSalesKeys } from "@/lib/features/growth/telegram-ad-sales-query";

export async function readScopedAdSale(scope: ApiRequestScope, saleId: string, signal?: AbortSignal) {
  assertActiveRequestScope(scope);
  const sale = signal
    ? await telegramAdSalesApi.getSale(saleId, scope, signal)
    : await telegramAdSalesApi.getSale(saleId, scope);
  assertActiveRequestScope(scope);
  if (sale.id !== saleId || sale.workspaceId !== scope.workspaceId)
    throw new Error("Unexpected deal identity.");
  return sale;
}

/** Only a fresh, scope-bound read can populate the actor-private detail cache. */
export function reconcileScopedAdSale(client: QueryClient, scope: ApiRequestScope, sale: TelegramAdSale) {
  assertActiveRequestScope(scope);
  if (sale.workspaceId !== scope.workspaceId) throw new Error("Unexpected deal workspace.");
  reconcileTelegramAdSaleCache(client, { type: "update", sale });
  client.setQueryData(telegramAdSalesKeys.scopedDetail(scope.workspaceId, scope.actorId, sale.id), sale);
}

/** One scoped proof read per open deal/scope. No cached data until proof succeeds. */
export function useScopedAdSaleDetail(scope: ApiRequestScope, saleId: string, enabled: boolean) {
  const client = useQueryClient();
  return useQuery({
    queryKey: telegramAdSalesKeys.scopedDetail(scope.workspaceId, scope.actorId, saleId),
    queryFn: async ({ signal }) => {
      const sale = await readScopedAdSale(scope, saleId, signal);
      if (signal.aborted) throw new Error("Deal read was cancelled.");
      assertActiveRequestScope(scope);
      // Existing page/calendar observers need placement channel IDs for product
      // options. Publish the verified detail, not an extra unscoped HTTP read.
      client.setQueryData(telegramAdSalesKeys.detail(saleId), sale);
      return sale;
    },
    enabled,
    retry: false,
    refetchOnMount: "always",
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
    staleTime: 30_000,
    gcTime: 0,
  });
}
