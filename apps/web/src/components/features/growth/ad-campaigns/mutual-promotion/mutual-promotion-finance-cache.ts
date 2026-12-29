import type { QueryClient } from "@tanstack/react-query";
import type { MutualPromotionFolderDetail } from "@telegram-system/shared";
import { invalidateCalendarChannels } from "@/lib/features/telegram/calendar-cache";
import {
  accountKeys,
  dashboardKeys,
  mutualPromotionFolderKeys,
  telegramChannelKeys,
} from "@/lib/query-keys";

export async function reconcileMutualPromotionFolder(
  queryClient: QueryClient,
  folder: MutualPromotionFolderDetail,
  financeChanged = false,
) {
  queryClient.setQueryData(mutualPromotionFolderKeys.detail(folder.id), folder);
  await Promise.all([
    // A changed folder may have removed a participant, so its response alone
    // cannot identify every affected channel.
    invalidateCalendarChannels(queryClient),
    queryClient.invalidateQueries({
      queryKey: mutualPromotionFolderKeys.detail(folder.id),
      predicate: (query) => query.queryKey.length > 3,
    }),
    queryClient.invalidateQueries({
      queryKey: [...mutualPromotionFolderKeys.all, "list"],
    }),
    queryClient.invalidateQueries({ queryKey: telegramChannelKeys.lists() }),
    queryClient.invalidateQueries({ queryKey: telegramChannelKeys.cardLists() }),
    queryClient.invalidateQueries({
      queryKey: telegramChannelKeys.trafficAttributions(),
    }),
    ...(financeChanged
      ? [invalidateMutualPromotionFinance(queryClient, folder)]
      : []),
  ]);
}

export async function invalidateMutualPromotionFinance(
  queryClient: QueryClient,
  folder: MutualPromotionFolderDetail,
) {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: accountKeys.accounts() }),
    queryClient.invalidateQueries({ queryKey: accountKeys.transactions() }),
    queryClient.invalidateQueries({ queryKey: dashboardKeys.summary() }),
    ...folder.participants.map((participant) =>
      queryClient.invalidateQueries({
        queryKey: telegramChannelKeys.financialSummary(
          participant.telegramChannelId,
        ),
      }),
    ),
  ]);
}
