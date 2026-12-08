"use client";

import type { InfiniteData, QueryClient, QueryKey } from "@tanstack/react-query";
import type {
  CrmPurchasesPage,
  TelegramAdSale,
  TelegramAdSaleListItem,
} from "@telegram-system/shared";
import type { PaginatedResponse } from "../../api-types";
import {
  accountKeys,
  dashboardKeys,
  memberFinanceKeys,
  networkKeys,
  telegramChannelKeys,
  telegramPostKeys,
  telegramPublicationScheduleKeys,
} from "../../query-keys";
import { telegramCrmKeys } from "./telegram-crm-query";

type AdSalesListParams = {
  page?: number;
  pageSize?: number;
  status?: string;
  advertiserId?: string;
  search?: string;
  [key: string]: unknown;
};

export function shouldLoadAdSalesWorkspaceTimezone(
  tab: string,
  adSaleModalOpen: boolean,
  saleSelected: boolean,
) {
  return tab === "calendar" || adSaleModalOpen || saleSelected;
}

export const telegramAdSalesKeys = {
  nativeReschedules: (saleId: string, workspaceId: string, actorId: string) => ["telegram-ad-sales", "native-reschedules", saleId, workspaceId, actorId] as const,
  drafts: () => ["telegram-ad-sales", "drafts"] as const,
  checkoutOperations: (workspaceId: string, actorId: string) =>
    ["telegram-ad-sales", "checkout-operations", workspaceId, actorId] as const,
  checkoutOperation: (workspaceId: string, actorId: string, operationId: string) =>
    [...telegramAdSalesKeys.checkoutOperations(workspaceId, actorId), operationId] as const,
  listRoot: () => ["telegram-ad-sales", "sales"] as const,
  list: (params?: AdSalesListParams) =>
    [...telegramAdSalesKeys.listRoot(), params ?? {}] as const,
  detailRoot: () => ["telegram-ad-sale"] as const,
  detail: (saleId: string) =>
    [...telegramAdSalesKeys.detailRoot(), saleId] as const,
  scopedDetail: (workspaceId: string, actorId: string, saleId: string) =>
    [...telegramAdSalesKeys.detail(saleId), "scope", workspaceId, actorId] as const,
  crmRoot: () => ["telegram-ad-sales", "crm"] as const,
  crmAdvertisersRoot: () =>
    [...telegramAdSalesKeys.crmRoot(), "advertisers"] as const,
  crmAdvertisers: (params?: Record<string, unknown>) =>
    [...telegramAdSalesKeys.crmAdvertisersRoot(), params ?? {}] as const,
  settingsRoot: () => ["telegram-ad-sales", "settings"] as const,
  workspaceSettings: () =>
    [...telegramAdSalesKeys.settingsRoot(), "workspace"] as const,
  preferences: () =>
    [...telegramAdSalesKeys.settingsRoot(), "preferences"] as const,
  availabilityRoot: () => ["telegram-ad-availability"] as const,
  availability: (params: Record<string, unknown>) =>
    [...telegramAdSalesKeys.availabilityRoot(), params] as const,
  products: (params?: Record<string, unknown>) =>
    ["telegram-ad-products", params ?? {}] as const,
  channelProducts: (channelId: string) =>
    ["telegram-ad-products", "channel", channelId] as const,
  productsByChannels: (channelIds: string[]) =>
    ["telegram-ad-products", "channels", [...channelIds].sort()] as const,
  channelSetup: (channelId: string) =>
    ["telegram-ad-sales", "channel-setup", channelId] as const,
  policy: (channelId: string) => ["telegram-ad-policy", channelId] as const,
  baseline: (channelId: string) => ["telegram-ad-baseline", channelId] as const,
  priceHistory: (channelId: string, params?: Record<string, unknown>) =>
    ["telegram-ad-price-history", channelId, params ?? {}] as const,
  analyticsRoot: () => ["telegram-ad-analytics"] as const,
  analytics: (params?: Record<string, unknown>) =>
    [...telegramAdSalesKeys.analyticsRoot(), params ?? {}] as const,
  analyticsOverview: (params?: Record<string, unknown>) =>
    [...telegramAdSalesKeys.analyticsRoot(), "overview", params ?? {}] as const,
  analyticsSummary: (params?: Record<string, unknown>) =>
    [...telegramAdSalesKeys.analyticsRoot(), "summary", params ?? {}] as const,
  channelAnalytics: (channelId: string, params?: Record<string, unknown>) =>
    [
      ...telegramAdSalesKeys.analyticsRoot(),
      "channel",
      channelId,
      params ?? {},
    ] as const,
  networkAnalytics: (networkId: string, params?: Record<string, unknown>) =>
    [
      ...telegramAdSalesKeys.analyticsRoot(),
      "network",
      networkId,
      params ?? {},
    ] as const,
  revenueSeries: (params?: Record<string, unknown>) =>
    [
      ...telegramAdSalesKeys.analyticsRoot(),
      "revenue-series",
      params ?? {},
    ] as const,
  pricingSeries: (params?: Record<string, unknown>) =>
    [
      ...telegramAdSalesKeys.analyticsRoot(),
      "pricing-series",
      params ?? {},
    ] as const,
  inventory: (params?: Record<string, unknown>) =>
    [...telegramAdSalesKeys.analyticsRoot(), "inventory", params ?? {}] as const,
  alerts: (params?: Record<string, unknown>) =>
    [...telegramAdSalesKeys.analyticsRoot(), "alerts", params ?? {}] as const,
} as const;

function listParams(queryKey: QueryKey): AdSalesListParams {
  const params = queryKey[2];
  return params && typeof params === "object"
    ? (params as AdSalesListParams)
    : {};
}

function saleMatchesList(sale: TelegramAdSale, params: AdSalesListParams) {
  if (params.status && sale.status !== params.status) return false;
  if (params.advertiserId && sale.advertiserId !== params.advertiserId) {
    return false;
  }
  return true;
}

function withTotalDelta(
  current: PaginatedResponse<TelegramAdSaleListItem>,
  delta: number,
) {
  const totalItems = Math.max(0, current.pagination.totalItems + delta);
  const totalPages = Math.ceil(totalItems / current.pagination.pageSize);
  return {
    ...current.pagination,
    totalItems,
    totalPages,
    hasNextPage: current.pagination.page < totalPages,
    hasPreviousPage: current.pagination.page > 1,
  };
}

export type TelegramAdSaleCacheChange =
  | { type: "create"; sale: TelegramAdSale }
  | { type: "update"; sale: TelegramAdSale }
  | { type: "delete"; saleId: string };

/** Financial/placement changes invalidate only linked CRM purchase projections. */
function invalidateCrmPurchasesForSale(client: QueryClient, saleId: string, nextContactId?: string | null) {
  const contactIds = new Set<string>();
  const previous = client.getQueryData<TelegramAdSale>(telegramAdSalesKeys.detail(saleId));
  if (previous?.advertiserId) contactIds.add(previous.advertiserId);
  if (nextContactId) contactIds.add(nextContactId);
  for (const [key, data] of client.getQueriesData<InfiniteData<CrmPurchasesPage>>({ queryKey: telegramCrmKeys.purchasesRoot() })) {
    if (typeof key[2] === "string" && data?.pages.some(page => page.items.some(sale => sale.id === saleId))) contactIds.add(key[2]);
  }
  return Promise.all([...contactIds].map(id => client.invalidateQueries({ queryKey: telegramCrmKeys.purchases(id), exact: true })));
}

/** Reconciles only pages whose membership is knowable from the cached row. */
export function reconcileTelegramAdSaleCache(
  queryClient: QueryClient,
  change: TelegramAdSaleCacheChange,
) {
  void invalidateCrmPurchasesForSale(queryClient, change.type === "delete" ? change.saleId : change.sale.id, change.type === "delete" ? undefined : change.sale.advertiserId);
  if (change.type === "delete") {
    queryClient.removeQueries({
      queryKey: telegramAdSalesKeys.detail(change.saleId),
    });
  } else {
    queryClient.setQueryData(
      telegramAdSalesKeys.detail(change.sale.id),
      change.sale,
    );
  }

  for (const [queryKey, current] of queryClient.getQueriesData<
    PaginatedResponse<TelegramAdSaleListItem>
  >({ queryKey: telegramAdSalesKeys.listRoot() })) {
    if (!current?.items) continue;
    const params = listParams(queryKey);
    const saleId = change.type === "delete" ? change.saleId : change.sale.id;
    const existingIndex = current.items.findIndex((item) => item.id === saleId);

    if (change.type === "delete") {
      if (existingIndex < 0) continue;
      queryClient.setQueryData(queryKey, {
        ...current,
        items: current.items.filter((item) => item.id !== saleId),
        pagination: withTotalDelta(current, -1),
      });
      continue;
    }

    if (params.search?.trim()) {
      void queryClient.invalidateQueries({ queryKey, exact: true });
      continue;
    }

    const matches = saleMatchesList(change.sale, params);
    if (existingIndex >= 0) {
      queryClient.setQueryData(queryKey, {
        ...current,
        items: matches
          ? current.items.map((item) =>
              item.id === change.sale.id ? change.sale : item,
            )
          : current.items.filter((item) => item.id !== change.sale.id),
        pagination: matches
          ? current.pagination
          : withTotalDelta(current, -1),
      });
      continue;
    }

    if (change.type !== "create" || !matches || (params.page ?? 1) !== 1) {
      continue;
    }
    queryClient.setQueryData(queryKey, {
      ...current,
      items: [change.sale, ...current.items].slice(
        0,
        current.pagination.pageSize,
      ),
      pagination: withTotalDelta(current, 1),
    });
  }
}

export type TelegramAdSalesDerivedEffects = {
  availability?: boolean;
  analytics?: boolean;
  finance?: boolean;
  recognition?: boolean;
  dashboard?: boolean;
  managedPosts?: boolean;
  channelSummaries?: boolean;
  publicationCalendar?: boolean;
  crmContacts?: boolean;
  channelIds?: string[];
};

export async function invalidateTelegramAdSaleReads(
  queryClient: QueryClient,
  options: { saleId?: string; lists?: boolean },
) {
  await Promise.all([
    ...(options.saleId ? [invalidateCrmPurchasesForSale(queryClient, options.saleId)] : []),
    ...(options.saleId
      ? [
          queryClient.invalidateQueries({
            queryKey: telegramAdSalesKeys.detail(options.saleId),
          }),
        ]
      : []),
    ...(options.lists
      ? [
          queryClient.invalidateQueries({
            queryKey: telegramAdSalesKeys.listRoot(),
          }),
        ]
      : []),
  ]);
}

/** Invalidates server-derived read models only; list/detail rows are reconciled separately. */
export async function invalidateTelegramAdSalesDerivedQueries(
  queryClient: QueryClient,
  effects: TelegramAdSalesDerivedEffects,
) {
  const channelIds = [...new Set(effects.channelIds ?? [])];
  const invalidations = [
    ...(effects.availability
      ? [telegramAdSalesKeys.availabilityRoot()]
      : []),
    ...(effects.analytics ? [telegramAdSalesKeys.analyticsRoot()] : []),
    ...(effects.dashboard || effects.recognition ? [dashboardKeys.summary()] : []),
    ...(effects.finance || effects.recognition ? [accountKeys.transactions()] : []),
    ...(effects.finance ? [accountKeys.accounts(), memberFinanceKeys.all()] : []),
    ...(effects.managedPosts
      ? [
          ...channelIds.flatMap((channelId) => [
            telegramPostKeys.managedCalendar(channelId),
            telegramPostKeys.managedLists(channelId),
          ]),
          telegramPublicationScheduleKeys.occurrencesRoot(),
          telegramPublicationScheduleKeys.occurrencesByChannelsRoot(),
        ]
      : []),
    ...(effects.channelSummaries
      ? [
          telegramChannelKeys.lists(),
          telegramChannelKeys.cardLists(),
          networkKeys.list(),
          ...channelIds.flatMap((channelId) => [
            telegramChannelKeys.financialSummary(channelId),
            telegramChannelKeys.analytics(channelId),
          ]),
        ]
      : []),
    ...(effects.publicationCalendar
      ? [telegramPublicationScheduleKeys.calendarRoot()]
      : []),
    ...(effects.crmContacts ? [telegramCrmKeys.contactLists()] : []),
  ];
  await Promise.all(
    invalidations.map((queryKey) => queryClient.invalidateQueries({ queryKey })),
  );
}


/** Checkout commits sale/payment before the stream finishes reporting posts.
 * A disconnected stream can hide a committed receipt. Revalidate read models
 * without guessing the result or resetting the checkout's idempotency key.
 */
export async function invalidateTelegramAdSaleCheckoutFailure(
  client: QueryClient,
  checkout: {
    financeSkipped: boolean;
    advertiserId?: string | null;
    placements: Array<{ channelId: string; managedPostDraft?: unknown }>;
  },
) {
  const channelIds = checkout.placements.map(({ channelId }) => channelId);
  const hasPlacements = channelIds.length > 0;
  await Promise.all([
    invalidateTelegramAdSaleReads(client, { lists: true }),
    invalidateTelegramAdSalesDerivedQueries(client, {
      availability: hasPlacements,
      analytics: true,
      finance: !checkout.financeSkipped,
      recognition: !checkout.financeSkipped,
      managedPosts: checkout.placements.some(({ managedPostDraft }) => Boolean(managedPostDraft)),
      channelSummaries: hasPlacements,
      publicationCalendar: hasPlacements,
      crmContacts: true,
      channelIds,
    }),
    client.invalidateQueries({ queryKey: telegramCrmKeys.analytics() }),
    ...(checkout.advertiserId
      ? [client.invalidateQueries({ queryKey: telegramCrmKeys.purchases(checkout.advertiserId), exact: true })]
      : []),
  ]);
}
