import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import type { MutualPromotionFolderDetail } from "@telegram-system/shared";
import {
  accountKeys,
  dashboardKeys,
  telegramChannelKeys,
  telegramPublicationScheduleKeys,
} from "@/lib/query-keys";
import { reconcileMutualPromotionFolder } from "./mutual-promotion-finance-cache";
import { invalidateCalendarChannels } from "@/lib/features/telegram/calendar-cache";

const folder = {
  id: "folder-1",
  participants: [{ telegramChannelId: "channel-1", expense: { amount: 5 } }],
} as MutualPromotionFolderDetail;

describe("reconcileMutualPromotionFolder", () => {
  it("invalidates board ranges when a deleted promotion's channels are unknown", async () => {
    const client = new QueryClient();
    const key = telegramPublicationScheduleKeys.dashboard("w", ["channel-1"], { from: "2026-12-01T00:00:00Z", to: "2026-12-08T00:00:00Z" });
    client.setQueryData(key, {});
    await invalidateCalendarChannels(client);
    expect(client.getQueryState(key)?.isInvalidated).toBe(true);
  });
  it("invalidates cached board and week when a promotion changes", async () => {
    const client = new QueryClient();
    const range = { from: "2026-12-01T00:00:00Z", to: "2026-12-08T00:00:00Z" };
    const board = telegramPublicationScheduleKeys.dashboard("w", ["channel-1"], range);
    const week = telegramPublicationScheduleKeys.occurrences("channel-1", range);
    client.setQueryData(board, {}); client.setQueryData(week, []);
    await reconcileMutualPromotionFolder(client, folder);
    expect(client.getQueryState(board)?.isInvalidated).toBe(true);
    expect(client.getQueryState(week)?.isInvalidated).toBe(true);
  });
  it("invalidates Finance reads only after an expense-changing action", async () => {
    const client = new QueryClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");

    await reconcileMutualPromotionFolder(client, folder);
    expect(invalidate).not.toHaveBeenCalledWith({
      queryKey: accountKeys.transactions(),
    });

    invalidate.mockClear();
    await reconcileMutualPromotionFolder(
      client,
      folder,
      true,
    );
    expect(invalidate).toHaveBeenCalledWith({ queryKey: accountKeys.accounts() });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: accountKeys.transactions() });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: dashboardKeys.summary() });
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: telegramChannelKeys.financialSummary("channel-1"),
    });
  });
});
