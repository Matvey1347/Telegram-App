"use client";

import { useQuery } from "@tanstack/react-query";
import { telegramChannelsApi, type TelegramChannel } from "@/lib/api";
import { telegramChannelKeys } from "@/lib/query-keys";

export function useAdSalesChannels(enabled: boolean, scope?: { workspaceId: string; userId: string }) {
  const key = telegramChannelKeys.select({ owned: true });
  const query = useQuery({
    queryKey: scope ? [...key, scope.workspaceId, scope.userId] : key,
    queryFn: () => scope
      ? telegramChannelsApi.select({ owned: true }, scope.workspaceId)
      : telegramChannelsApi.select({ owned: true }),
    ...(scope ? { placeholderData: () => undefined, refetchOnMount: "always" as const } : {}),
    enabled,
  });
  const channels = (query.data ?? []) as unknown as TelegramChannel[];
  const saleableChannels = (query.data?.filter(
    (channel) => channel.canPostMessages,
  ) ?? []) as unknown as TelegramChannel[];
  return { query, channels, saleableChannels };
}
