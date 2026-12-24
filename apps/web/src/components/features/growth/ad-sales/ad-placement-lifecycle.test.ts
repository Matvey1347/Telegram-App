import { describe, expect, it } from "vitest";
import {
  placementFormatLabel,
  placementProductLabel,
  placementRunWindow,
  placementTimer,
} from "./ad-placement-lifecycle";

describe("placementTimer", () => {
  it("counts down to publication before Telegram publishes the post", () => {
    expect(
      placementTimer(
        {
          managedPostId: "post-1",
          scheduledAt: "2026-08-27T10:00:00.000Z",
          publishedAt: null,
          plannedDeleteAt: null,
          deletedAt: null,
        } as never,
        new Date("2026-08-27T09:00:00.000Z").getTime(),
      ),
    ).toEqual({ phase: "publication", label: "Publishes in 01:00:00" });
  });

  it("uses each placement's own deletion deadline", () => {
    const base = {
      scheduledAt: "2026-08-27T09:30:00.000Z",
      publishedAt: "2026-08-27T09:31:00.000Z",
      deletedAt: null,
    };
    expect(
      placementTimer(
        {
          ...base,
          plannedDeleteAt: "2026-08-28T10:31:00.000Z",
        } as never,
        new Date("2026-08-27T10:00:00.000Z").getTime(),
      )?.label,
    ).toBe("Auto-delete in 1d 00:31:00");
  });

  it("does not show publication pending without a linked post", () => {
    expect(
      placementTimer(
        {
          managedPostId: null,
          telegramPostId: null,
          managedPost: null,
          scheduledAt: "2026-08-25T13:30:00.000Z",
          publishedAt: null,
          plannedDeleteAt: null,
          deletedAt: null,
        } as never,
        new Date("2026-08-25T14:05:00.000Z").getTime(),
      ),
    ).toBeNull();
  });

  it("shows deletion complete only after the post is confirmed auto-deleted", () => {
    expect(
      placementTimer(
        {
          scheduledAt: "2026-08-25T17:00:00.000Z",
          publishedAt: "2026-08-25T17:00:00.000Z",
          plannedDeleteAt: "2026-08-27T18:00:00.000Z",
          deletedAt: null,
          managedPost: { telegramRemoteStatus: "AUTO_DELETED" },
        } as never,
        new Date("2026-08-27T18:05:00.000Z").getTime(),
      ),
    ).toEqual({ phase: "complete", label: "Automatically deleted" });
  });

  it("keeps a future publication pending when a remote reference is missing", () => {
    expect(
      placementTimer(
        {
          managedPostId: "post-1",
          scheduledAt: "2026-08-26T17:00:00.000Z",
          publishedAt: null,
          plannedDeleteAt: "2026-08-28T18:00:00.000Z",
          deletedAt: null,
          managedPost: { telegramRemoteStatus: "MISSING" },
        } as never,
        new Date("2026-08-25T17:00:00.000Z").getTime(),
      ),
    ).toEqual({ phase: "publication", label: "Publishes in 1d 00:00:00" });
  });

  it("shows a retryable publication error instead of pending", () => {
    expect(
      placementTimer(
        {
          scheduledAt: "2026-08-25T13:30:00.000Z",
          publishedAt: null,
          plannedDeleteAt: null,
          deletedAt: null,
          managedPost: { status: "FAILED", lastError: "bot unavailable" },
        } as never,
        new Date("2026-08-25T14:05:00.000Z").getTime(),
      ),
    ).toEqual({
      phase: "publication",
      label: "Publication failed. Try again.",
    });
  });

  it("prefers a confirmed publication over an old error message", () => {
    expect(
      placementTimer(
        {
          scheduledAt: "2026-08-25T13:30:00.000Z",
          publishedAt: "2026-08-25T14:05:00.000Z",
          plannedDeleteAt: null,
          deletedAt: null,
          managedPost: { status: "PUBLISHED", lastError: "old error" },
        } as never,
        new Date("2026-08-25T14:06:00.000Z").getTime(),
      ),
    ).toBeNull();
  });

  it("shows the actual deletion time when a post stayed longer than planned", () => {
    expect(
      placementRunWindow({
        scheduledAt: "2026-08-20T09:00:00.000Z",
        publishedAt: "2026-08-20T09:00:00.000Z",
        plannedDeleteAt: "2026-08-21T09:00:00.000Z",
        deletedAt: "2026-08-22T12:00:00.000Z",
      } as never),
    ).toContain("22/08/2026");
  });

  it("formats the completed placement window in the channel timezone", () => {
    expect(
      placementRunWindow({
        scheduledAt: "2026-10-07T17:00:00.000Z",
        publishedAt: "2026-10-07T17:00:00.000Z",
        plannedDeleteAt: "2026-10-08T17:00:00.000Z",
        deletedAt: null,
        timezone: "Europe/Warsaw",
      } as never),
    ).toContain("07/10/2026, 19:00");
  });
});

describe("placementFormatLabel", () => {
  it("formats the stored top and feed durations", () => {
    expect(
      placementFormatLabel({
        topDurationMinutesSnapshot: 60,
        feedDurationHoursSnapshot: 24,
        isPermanentSnapshot: false,
      } as never),
    ).toBe("1/24");
  });

  it("preserves sub-hour and permanent formats", () => {
    expect(
      placementFormatLabel({
        topDurationMinutesSnapshot: 30,
        feedDurationHoursSnapshot: null,
        isPermanentSnapshot: true,
      } as never),
    ).toBe("30m/∞");
  });
});

describe("placementProductLabel", () => {
  const sold = {
    telegramAdProductId: "format-48",
    topDurationMinutesSnapshot: 120,
    feedDurationHoursSnapshot: 48,
    isPermanentSnapshot: false,
  } as never;

  it("shows the hours a deal was sold with instead of the renamed format", () => {
    const day3 = { ...(sold as object), telegramAdProductId: "format-72", topDurationMinutesSnapshot: 180, feedDurationHoursSnapshot: 72 } as never;
    expect(placementProductLabel(day3, { id: "format-72", name: "1/72" })).toBe("3/72");
    // 2/48 is an option of its own, so 1/48 keeps its name next to it.
    expect(placementProductLabel(sold, { id: "format-48", name: "1/48" })).toBe("1/48");
  });

  it("keeps other formats and custom names as they are", () => {
    expect(placementProductLabel(sold, { id: "format-72", name: "1/72" })).toBe("1/72");
    expect(placementProductLabel(sold, { id: "format-48", name: "Weekend" })).toBe("Weekend");
    expect(placementProductLabel(sold, { id: "format-48", name: "3/48" })).toBe("3/48");
  });

  it("names a deal sold without auto-delete", () => {
    const permanent = { ...(sold as object), isPermanentSnapshot: true } as never;
    expect(placementProductLabel(permanent, { id: "format-48", name: "1/48" })).toBe("No auto-delete");
  });
});
