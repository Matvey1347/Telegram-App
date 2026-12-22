import { describe, expect, it } from "vitest";
import { telegramSystemBotKeys } from "./query-keys";

describe("telegramSystemBotKeys", () => {
  it("isolates task subscriptions by workspace", () => {
    expect(telegramSystemBotKeys.subscriptions("workspace-a")).toEqual([
      "telegram-system-bot",
      "subscriptions",
      "workspace-a",
    ]);
    expect(telegramSystemBotKeys.subscriptions("workspace-b")).not.toEqual(
      telegramSystemBotKeys.subscriptions("workspace-a"),
    );
  });
});

describe("Telegram query key contracts", () => {
  it("preserves publication prefixes, channel ordering and workspace scope", async () => {
    const { telegramChannelKeys, telegramPostKeys, telegramPublicationScheduleKeys } = await import("./query-keys");
    const range = { from: "2026-12-01", to: "2026-12-31" };
    const ids = ["channel-b", "channel-a"];
    expect(telegramChannelKeys.list(false, true)).toEqual(["telegram-channels", "list", false, true]);
    expect(telegramPostKeys.managedList("channel-a", { status: "scheduled" })).toEqual([
      "telegram-managed-posts", "channel-a", "list", { status: "scheduled" },
    ]);
    expect(telegramPublicationScheduleKeys.occurrencesByChannels(ids, range)).toEqual([
      "telegram-publication-schedules", "occurrences-by-channels", ["channel-a", "channel-b"], range,
    ]);
    expect(ids).toEqual(["channel-b", "channel-a"]);
    expect(telegramPublicationScheduleKeys.calendar("schedule-1", range, "workspace-1")).toEqual([
      "telegram-publication-schedules", "calendar", "schedule-1", range, "workspace-1",
    ]);
  });
});
