import { describe, expect, it } from "vitest";
import {
  networkKeys, telegramAccountKeys, telegramAdSalesKeys, telegramAiPostingKeys,
  telegramChannelKeys, telegramChannelNetworkKeys, telegramContentHypothesisKeys,
  telegramPostKeys, telegramPublicationScheduleKeys, telegramSystemBotKeys,
} from "./query-keys";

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
  it("preserves publication prefixes, channel ordering and workspace scope", () => {
    const range = { from: "2026-12-01", to: "2026-12-31" };
    const ids = ["channel-b", "channel-a"];
    expect(telegramChannelKeys.list(false, true)).toEqual(["telegram-channels", "list", false, true]);
    expect(telegramPostKeys.managedList("channel-a", { status: "scheduled" })).toEqual([
      "telegram-managed-posts", "channel-a", "list", { status: "scheduled" },
    ]);
    expect(telegramPublicationScheduleKeys.occurrencesByChannels(ids, range)).toEqual([
      "telegram-publication-schedules", "occurrences-by-channels", ["channel-a", "channel-b"], range,
    ]);
    expect(telegramPostKeys.managedLists("channel-a")).toEqual(["telegram-managed-posts", "channel-a", "list"]);
    expect(telegramPublicationScheduleKeys.occurrencesRoot()).toEqual(["telegram-publication-schedules", "occurrences"]);
    expect(telegramPublicationScheduleKeys.occurrencesByChannelsRoot()).toEqual(["telegram-publication-schedules", "occurrences-by-channels"]);
    expect(telegramPublicationScheduleKeys.calendarRoot()).toEqual(["telegram-publication-schedules", "calendar"]);
    expect(telegramPublicationScheduleKeys.calendar("schedule-1", range)).toEqual([
      "telegram-publication-schedules", "calendar", "schedule-1", range,
    ]);
    expect(telegramPublicationScheduleKeys.dashboard("workspace", ids, range)).toEqual([
      ...telegramPublicationScheduleKeys.calendarRoot(), "dashboard", "workspace", ["channel-a", "channel-b"], range,
    ]);
    expect(ids).toEqual(["channel-b", "channel-a"]);
    expect(telegramPublicationScheduleKeys.calendar("schedule-1", range, "workspace-1")).toEqual([
      "telegram-publication-schedules", "calendar", "schedule-1", range, "workspace-1",
    ]);
  });
});

  it("preserves Telegram factory exports and their key families", () => {
    expect(networkKeys.detail("network-1", "USD")).toEqual(["telegram-channel-network", "network-1", "USD"]);
    expect(telegramAdSalesKeys.campaignTracking("sale-1", "workspace-1")).toEqual(["telegram-ad-sales", "campaign-tracking", "sale-1", "workspace-1"]);
    expect(telegramAiPostingKeys.settings("channel-1")).toEqual(["telegram-ai-posting", "channel-1"]);
    expect(telegramChannelNetworkKeys.trafficAttribution("network-1")).toEqual(["telegram-channel-network-traffic-attribution", "network-1"]);
    expect(telegramContentHypothesisKeys.list("channel-1")).toEqual(["telegram-content-hypotheses", "channel-1", "list"]);
    expect(telegramAccountKeys.bots()).toEqual(["telegram-bots"]);
  });
