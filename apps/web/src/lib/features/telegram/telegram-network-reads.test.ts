import { QueryClient } from "@tanstack/react-query";
import { expect, it } from "vitest";
import { moveTelegramChannelBetweenLifecycleCaches, prependTelegramChannelToCaches, removeTelegramChannelFromCaches } from "./telegram-channel-cache";

it.each([
  ["deleting", (client: QueryClient) => removeTelegramChannelFromCaches(client, "c1")],
  ["archiving", (client: QueryClient) => moveTelegramChannelBetweenLifecycleCaches(client, { id: "c1", archivedAt: "2026-01-01" } as never)],
  ["importing", (client: QueryClient) => prependTelegramChannelToCaches(client, { id: "c1" } as never)],
])("%s a channel drops every network's details, sources and charts", (_, change) => {
  const client = new QueryClient();
  const keys = [
    ["telegram-channel-networks"],
    ["telegram-channel-network", "n1", "UAH"],
    ["telegram-channel-network-traffic-attribution", "n1"],
    ["telegram-channel-network-performance-history", "n2", "30d"],
  ];
  for (const key of keys) client.setQueryData(key, {});
  change(client);
  for (const key of keys) expect(client.getQueryState(key)?.isInvalidated, key.join()).toBe(true);
});
