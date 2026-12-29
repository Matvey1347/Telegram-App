import { describe, expect, it, vi } from "vitest";
import { createTelegramPublicationSchedulesApi } from "./telegram-publication-schedules-api";

describe("telegram publication schedules api", () => {
  it("bypasses server response cache for a fresh board and week check", async () => {
    const http = { get: vi.fn().mockResolvedValue({ data: [] }) };
    const client = createTelegramPublicationSchedulesApi(http as never);
    const range = { from: "2026-12-29T00:00:00Z", to: "2027-01-05T00:00:00Z" };
    await client.dashboardCalendar(["c1"], range, "w");
    await client.occurrences("c1", range, "w");
    expect(http.get).toHaveBeenNthCalledWith(1, "/telegram-publication-schedules/dashboard-calendar", {
      params: { ...range, channelIds: "c1" }, headers: { "X-Bypass-Response-Cache": "1", "X-Workspace-Id": "w" },
    });
    expect(http.get).toHaveBeenNthCalledWith(2, "/telegram-channels/c1/publication-schedule/occurrences", {
      params: range, headers: { "X-Bypass-Response-Cache": "1", "X-Workspace-Id": "w" },
    });
  });
  it("uses the workspace schedule and channel assignment contracts", async () => {
    const http = {
      get: vi.fn().mockResolvedValue({ data: [] }),
      post: vi.fn().mockResolvedValue({ data: { id: "s1" } }),
      put: vi.fn().mockResolvedValue({ data: { id: "a1" } }),
      patch: vi.fn(),
      delete: vi.fn(),
    };
    const client = createTelegramPublicationSchedulesApi(http as never);
    await client.list();
    await client.create({
      name: "Plan",
      iconId: "icon-1",
      slots: [{ title: "Post", kind: "CONTENT", time: "09:00" }],
    });
    await client.assign("c1", {
      scheduleId: "s1",
      selectionMode: "SUBSET",
      selectedSlotIds: ["slot1"],
    });
    expect(http.get).toHaveBeenCalledWith("/telegram-publication-schedules");
    expect(http.post).toHaveBeenCalledWith(
      "/telegram-publication-schedules",
      expect.objectContaining({ name: "Plan" }),
    );
    expect(http.put).toHaveBeenCalledWith(
      "/telegram-channels/c1/publication-schedule",
      { scheduleId: "s1", selectionMode: "SUBSET", selectedSlotIds: ["slot1"] },
    );
  });

  it("supports a silent assignment for a shared operation toast", async () => {
    const http = {
      put: vi.fn().mockResolvedValue({ data: { id: "a1" } }),
    };
    const silentFeedbackConfig = { headers: { "x-skip-feedback": "true" } };
    const client = createTelegramPublicationSchedulesApi(
      http as never,
      silentFeedbackConfig,
    );

    await client.assignQuiet("c1", {
      scheduleId: "s1",
      selectionMode: "SUBSET",
      selectedSlotIds: ["slot1"],
    });

    expect(http.put).toHaveBeenCalledWith(
      "/telegram-channels/c1/publication-schedule",
      { scheduleId: "s1", selectionMode: "SUBSET", selectedSlotIds: ["slot1"] },
      silentFeedbackConfig,
    );
  });

  it("reads posts under ad tops silently, so date/time changes raise no success toast", async () => {
    const http = {
      post: vi.fn().mockResolvedValue({ data: [] }),
    };
    const silentFeedbackConfig = { headers: { "x-skip-feedback": "true" } };
    const client = createTelegramPublicationSchedulesApi(
      http as never,
      silentFeedbackConfig,
    );
    const ads = [{ channelId: "c1", at: "2026-12-26T10:00:00Z", minutes: 30 }];

    await client.postsUnderTops(ads);

    expect(http.post).toHaveBeenCalledWith(
      "/telegram-publication-schedules/posts-under-tops",
      { ads },
      silentFeedbackConfig,
    );
  });

  it("requests occurrences for all selected channels in one call", async () => {
    const http = {
      get: vi.fn().mockResolvedValue({ data: { c1: [], c2: [] } }),
    };
    const client = createTelegramPublicationSchedulesApi(http as never);
    const range = {
      from: "2026-10-24T00:00:00.000Z",
      to: "2026-10-25T00:00:00.000Z",
    };
    await expect(
      client.occurrencesByChannels(["c1", "c2"], range),
    ).resolves.toEqual({ c1: [], c2: [] });
    expect(http.get).toHaveBeenCalledWith(
      "/telegram-publication-schedules/occurrences",
      {
        params: { ...range, channelIds: "c1,c2" },
      },
    );
  });

  it("requests one plan occupancy calendar instead of joining channel requests", async () => {
    const http = {
      get: vi
        .fn()
        .mockResolvedValue({
          data: {
            scheduleId: "schedule-1",
            channelIds: [],
            occurrencesByChannel: {},
            events: [],
          },
        }),
    };
    const client = createTelegramPublicationSchedulesApi(http as never);
    const range = {
      from: "2026-10-24T00:00:00.000Z",
      to: "2026-10-25T00:00:00.000Z",
    };

    await client.calendar("schedule-1", range);

    expect(http.get).toHaveBeenCalledWith(
      "/telegram-publication-schedules/calendar",
      {
        params: { ...range, scheduleId: "schedule-1" },
      },
    );
  });

  it("omits the schedule id to let the API resolve the default calendar", async () => {
    const http = {
      get: vi.fn().mockResolvedValue({
        data: {
          scheduleId: "schedule-1",
          channelIds: [],
          occurrencesByChannel: {},
          events: [],
        },
      }),
    };
    const client = createTelegramPublicationSchedulesApi(http as never);
    const range = {
      from: "2026-10-24T00:00:00.000Z",
      to: "2026-11-05T00:00:00.000Z",
    };

    await client.calendar(undefined, range);

    expect(http.get).toHaveBeenCalledWith(
      "/telegram-publication-schedules/calendar",
      { params: range },
    );
  });
});
