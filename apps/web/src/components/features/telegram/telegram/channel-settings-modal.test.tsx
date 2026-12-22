import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ChannelSettingsModal } from "./channel-settings-modal";

const mocks = vi.hoisted(() => ({
  analyticsSources: vi.fn(),
  updateQuiet: vi.fn(),
  getChannel: vi.fn(),
  setPublishers: vi.fn(),
  getScheduleAssignment: vi.fn(),
  assignSchedule: vi.fn(),
  pushToast: vi.fn(),
}));

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return {
    ...actual,
    telegramChannelsApi: {
      ...actual.telegramChannelsApi,
      analyticsSources: mocks.analyticsSources,
      updateQuiet: mocks.updateQuiet,
      get: mocks.getChannel,
      setPublishers: mocks.setPublishers,
    },
    telegramPublicationSchedulesApi: {
      ...actual.telegramPublicationSchedulesApi,
      getAssignment: mocks.getScheduleAssignment,
      assignQuiet: mocks.assignSchedule,
    },
  };
});
vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({
    workspace: { access: { isOwner: true, permissionKeys: [] } },
  }),
}));
vi.mock("./channel-presentation-settings-modal", () => ({
  ChannelPresentationSettingsModal: ({
    draft,
    onDraftChange,
    onRegisterPendingChange,
  }: {
    draft: { tgStatUrl: string };
    onDraftChange: (patch: { tgStatUrl: string }) => void;
    onRegisterPendingChange?: (pending: boolean) => void;
  }) => (
    <>
      <button type="button" onClick={() => onRegisterPendingChange?.(true)}>
        Start register
      </button>
      <button type="button" onClick={() => onRegisterPendingChange?.(false)}>
        Finish register
      </button>
      <label>
        Appearance URL
        <input
          value={draft.tgStatUrl}
          onChange={(event) => onDraftChange({ tgStatUrl: event.target.value })}
        />
      </label>
    </>
  ),
}));
vi.mock("./channel-economics-editor", () => ({
  ChannelEconomicsEditor: ({
    draft,
    onDraftChange,
  }: {
    draft: { adBaseCpm: string; internalCpm: string };
    onDraftChange: (patch: {
      adBaseCpm?: string;
      internalCpm?: string;
    }) => void;
  }) => (
    <>
      <label>
        Draft CPM
        <input
          value={draft.adBaseCpm}
          onChange={(event) => onDraftChange({ adBaseCpm: event.target.value })}
        />
      </label>
      <label>
        Draft internal CPM
        <input
          value={draft.internalCpm}
          onChange={(event) =>
            onDraftChange({ internalCpm: event.target.value })
          }
        />
      </label>
    </>
  ),
}));
vi.mock("./channel-system-bot-access-modal", () => ({
  ChannelSystemBotAccessModal: ({
    onPendingChange,
  }: {
    onPendingChange?: (pending: boolean) => void;
  }) => (
    <div>
      Bot settings content
      <button type="button" onClick={() => onPendingChange?.(true)}>
        Start check
      </button>
      <button type="button" onClick={() => onPendingChange?.(false)}>
        Finish check
      </button>
    </div>
  ),
}));
vi.mock("./channel-publication-schedule-settings", () => ({
  ChannelPublicationScheduleSettings: ({
    onChange,
  }: {
    onChange: (value: {
      scheduleId: string;
      selectedSlotIds: string[];
    }) => void;
  }) => (
    <button
      type="button"
      onClick={() =>
        onChange({ scheduleId: "schedule-1", selectedSlotIds: ["slot-1"] })
      }
    >
      Choose schedule slots
    </button>
  ),
}));
vi.mock("@/providers/toast-provider", () => ({
  useAppToast: () => ({ pushToast: mocks.pushToast }),
}));

describe("ChannelSettingsModal", () => {
  it("loads a missing report setting and does not change it when saving other settings", async () => {
    mocks.getChannel.mockResolvedValue({
      organicBotPublicationNotificationsEnabled: true,
    });
    mocks.updateQuiet.mockReset().mockResolvedValue({});
    mocks.getScheduleAssignment.mockResolvedValue(null);
    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <ChannelSettingsModal
          channel={{ id: "channel-1", title: "Test" } as never}
          initialTab="schedule"
          onClose={vi.fn()}
        />
      </QueryClientProvider>,
    );
    expect(
      await screen.findByRole("checkbox", {
        name: /organic publication reports/i,
        checked: true,
      }),
    ).toBeEnabled();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mocks.updateQuiet).toHaveBeenCalled());
    expect(mocks.updateQuiet.mock.calls[0][1]).not.toHaveProperty(
      "organicBotPublicationNotificationsEnabled",
    );
  });
  it("saves the channel's organic publication report setting", async () => {
    mocks.updateQuiet.mockReset().mockResolvedValue({});
    mocks.getScheduleAssignment.mockResolvedValue(null);
    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <ChannelSettingsModal
          channel={
            {
              id: "channel-1",
              title: "Test",
              organicBotPublicationNotificationsEnabled: false,
            } as never
          }
          initialTab="schedule"
          onClose={vi.fn()}
        />
      </QueryClientProvider>,
    );
    await userEvent.click(
      screen.getByRole("checkbox", { name: /organic publication reports/i }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mocks.updateQuiet).toHaveBeenCalled());
    expect(mocks.updateQuiet.mock.calls[0][1]).toMatchObject({
      organicBotPublicationNotificationsEnabled: true,
    });
  });
  it("saves publisher edits after switching tabs using the modal Save", async () => {
    mocks.analyticsSources.mockResolvedValue({
      sources: [
        {
          sourceId: "primary",
          sourceType: "BOT",
          displayName: "primary",
          publishingOrder: 1,
          permissions: { canPostMessages: true },
        },
        {
          sourceId: "free",
          sourceType: "BOT",
          displayName: "free",
          publishingOrder: null,
          permissions: { canPostMessages: true },
        },
      ],
    });
    mocks.updateQuiet.mockResolvedValue({});
    mocks.setPublishers.mockResolvedValue([]);
    mocks.getScheduleAssignment.mockResolvedValue(null);
    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <ChannelSettingsModal
          channel={{ id: "channel-1", title: "Test" } as never}
          initialTab="sources"
          onClose={vi.fn()}
        />
      </QueryClientProvider>,
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "Assign free" }),
    );
    await userEvent.click(screen.getByRole("tab", { name: /Appearance/ }));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(mocks.setPublishers).toHaveBeenCalledWith("channel-1", [
        "primary",
        "free",
      ]),
    );
  });
  it("uses authoritative source flags when the initial channel summary lacks them", async () => {
    mocks.analyticsSources.mockResolvedValue({
      sources: [],
      sourceHealth: {
        syncIncludePostMetrics: {
          enabled: true,
          status: "ok",
          lastSuccessAt: "2026-12-19T10:00:00Z",
        },
      },
    });
    mocks.updateQuiet.mockReset().mockResolvedValue({});
    mocks.getScheduleAssignment.mockResolvedValue(null);
    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <ChannelSettingsModal
          channel={
            {
              id: "channel-1",
              title: "Business",
              autoSyncEnabled: true,
            } as never
          }
          initialTab="sources"
          onClose={vi.fn()}
        />
      </QueryClientProvider>,
    );
    const toggle = await screen.findByRole("button", {
      name: "Post metrics",
      pressed: true,
    });
    await userEvent.click(toggle);
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mocks.updateQuiet).toHaveBeenCalled());
    expect(mocks.updateQuiet.mock.calls[0][1]).toMatchObject({
      syncIncludePostMetrics: false,
    });
  });
  it("shows source collection states and the last confirmed collection", async () => {
    mocks.analyticsSources.mockResolvedValue({
      sources: [],
      sourceHealth: {
        syncIncludePublicInfo: {
          status: "ok",
          lastSuccessAt: "2026-12-19T10:00:00Z",
        },
        syncIncludeAudienceSnapshot: {
          status: "stale",
          ageDays: 4,
          isStale: true,
          lastSuccessAt: "2026-12-16T10:00:00Z",
        },
        syncIncludePostMetrics: {
          status: "error",
          errorCode: "CHAT_ADMIN_REQUIRED",
          lastSuccessAt: null,
        },
        syncIncludeChannelStats: { status: "disabled", lastSuccessAt: null },
      },
    });
    mocks.getScheduleAssignment.mockResolvedValue(null);
    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <ChannelSettingsModal
          channel={
            {
              id: "channel-1",
              title: "Business",
              autoSyncEnabled: true,
              syncIncludePublicInfo: true,
              syncIncludeAudienceSnapshot: true,
              syncIncludePostMetrics: true,
              syncIncludeChannelStats: false,
            } as never
          }
          initialTab="sources"
          onClose={vi.fn()}
        />
      </QueryClientProvider>,
    );
    expect(await screen.findByText(/stale \(4 days\)/i)).toBeInTheDocument();
    expect(
      screen.getAllByText(/administrator access is required/i).length,
    ).toBeGreaterThan(0);
    expect(
      screen.getByText(/automatic sync is on, but post metrics failed/i),
    ).toBeInTheDocument();
    expect(
      screen.getAllByText(/last confirmed collection/i).length,
    ).toBeGreaterThan(0);
    expect(
      screen.getByText(
        /automatic sync is on, but channel statistics are disabled/i,
      ),
    ).toBeInTheDocument();
  });

  it("does not warn about automatic collection when automatic sync is off", async () => {
    mocks.analyticsSources.mockResolvedValue({
      sources: [],
      sourceHealth: {
        syncIncludeChannelStats: {
          enabled: true,
          status: "disabled",
          autoSyncEnabled: false,
          isStale: true,
          lastSuccessAt: "2026-10-01T00:00:00Z",
        },
      },
    });
    mocks.getScheduleAssignment.mockResolvedValue(null);
    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <ChannelSettingsModal
          channel={
            {
              id: "channel-1",
              title: "Business",
              autoSyncEnabled: false,
              syncIncludeChannelStats: true,
            } as never
          }
          initialTab="sources"
          onClose={vi.fn()}
        />
      </QueryClientProvider>,
    );
    await screen.findByText(/last confirmed collection: .*disabled/i);
    expect(screen.queryByText(/automatic sync is on/i)).not.toBeInTheDocument();
  });
  beforeEach(() => {
    mocks.pushToast.mockReset();
  });

  it.each([
    ["Channel statistics", "syncIncludeChannelStats"],
    ["Audience snapshot", "syncIncludeAudienceSnapshot"],
    ["Post metrics", "syncIncludePostMetrics"],
    ["Public info", "syncIncludePublicInfo"],
    ["Invite links", "syncIncludeInviteLinks"],
    ["Managed posts", "syncIncludeManagedPosts"],
    ["Post history", "syncIncludeHistoricalPosts"],
    ["Older posts", "syncIncludeOlderPosts"],
  ])("saves only the changed %s flag", async (label, key) => {
    mocks.analyticsSources.mockResolvedValue({ sources: [] });
    mocks.updateQuiet.mockReset().mockResolvedValue({});
    mocks.getScheduleAssignment.mockResolvedValue(null);
    const flags = Object.fromEntries(
      [
        "syncIncludeChannelStats",
        "syncIncludeAudienceSnapshot",
        "syncIncludePostMetrics",
        "syncIncludePublicInfo",
        "syncIncludeInviteLinks",
        "syncIncludeManagedPosts",
        "syncIncludeHistoricalPosts",
        "syncIncludeOlderPosts",
      ].map((name) => [name, true]),
    );
    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <ChannelSettingsModal
          channel={{ id: "channel-1", title: "Business", ...flags } as never}
          initialTab="sources"
          onClose={vi.fn()}
        />
      </QueryClientProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: label }));
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mocks.updateQuiet).toHaveBeenCalled());
    const payload = mocks.updateQuiet.mock.calls[0][1];
    expect(payload[key]).toBe(false);
    expect(payload).not.toHaveProperty("autoSyncEnabled");
    for (const other of Object.keys(flags).filter((name) => name !== key))
      expect(payload).not.toHaveProperty(other);
  });

  it("uses saved automatic sync state and saves an explicit change", async () => {
    mocks.analyticsSources.mockResolvedValue({
      sources: [],
      sourceHealth: {
        syncIncludeChannelStats: {
          enabled: true,
          status: "unknown",
          autoSyncEnabled: false,
        },
      },
    });
    mocks.updateQuiet.mockReset().mockResolvedValue({});
    mocks.getScheduleAssignment.mockResolvedValue(null);
    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <ChannelSettingsModal
          channel={
            {
              id: "channel-1",
              title: "Business",
              autoSyncEnabled: true,
            } as never
          }
          initialTab="sources"
          onClose={vi.fn()}
        />
      </QueryClientProvider>,
    );
    const toggle = screen.getByRole("button", { name: "Automatic sync" });
    await waitFor(() =>
      expect(toggle).toHaveAttribute("aria-pressed", "false"),
    );
    await userEvent.click(toggle);
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mocks.updateQuiet).toHaveBeenCalled());
    expect(mocks.updateQuiet.mock.calls[0][1].autoSyncEnabled).toBe(true);
  });

  it("marks automatic sync and post limit as unsaved and resets on revert", async () => {
    mocks.analyticsSources.mockResolvedValue({ sources: [] });
    mocks.updateQuiet.mockReset().mockResolvedValue({});
    mocks.getScheduleAssignment.mockResolvedValue(null);
    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <ChannelSettingsModal
          channel={
            {
              id: "channel-1",
              title: "Business",
              autoSyncEnabled: true,
            } as never
          }
          initialTab="sources"
          onClose={vi.fn()}
        />
      </QueryClientProvider>,
    );
    const toggle = screen.getByRole("button", { name: "Automatic sync" });
    expect(screen.queryByText("Unsaved changes")).not.toBeInTheDocument();
    await userEvent.click(toggle);
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
    await userEvent.click(toggle);
    expect(screen.queryByText("Unsaved changes")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mocks.updateQuiet).toHaveBeenCalled());
    expect(mocks.updateQuiet.mock.calls[0][1]).not.toHaveProperty(
      "autoSyncEnabled",
    );
  });

  it("saves only the changed collection source and warns when channel stats are disabled", async () => {
    mocks.analyticsSources.mockResolvedValue({ sources: [] });
    mocks.updateQuiet.mockReset().mockResolvedValue({});
    mocks.getScheduleAssignment.mockResolvedValue(null);
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <ChannelSettingsModal
          channel={
            {
              id: "channel-1",
              title: "Business",
              autoSyncEnabled: true,
              syncIncludeChannelStats: false,
              syncIncludePostMetrics: false,
            } as never
          }
          initialTab="sources"
          onClose={vi.fn()}
        />
      </QueryClientProvider>,
    );

    expect(
      screen.getByText(
        /automatic sync is on, but channel statistics are disabled/i,
      ),
    ).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", { name: "Enable channel statistics" }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mocks.updateQuiet).toHaveBeenCalled());
    expect(mocks.updateQuiet.mock.calls[0][1]).toMatchObject({
      syncIncludeChannelStats: true,
    });
    expect(mocks.updateQuiet.mock.calls[0][1]).not.toHaveProperty(
      "syncIncludePostMetrics",
    );
  });

  it("saves schedule slots with the single modal Save button", async () => {
    mocks.analyticsSources.mockResolvedValue({ sources: [] });
    mocks.updateQuiet.mockResolvedValue({});
    mocks.getScheduleAssignment.mockResolvedValue(null);
    mocks.assignSchedule.mockReset().mockResolvedValue({});
    const onClose = vi.fn();
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const invalidateQueries = vi.spyOn(client, "invalidateQueries");
    render(
      <QueryClientProvider client={client}>
        <ChannelSettingsModal
          channel={{ id: "channel-1", title: "Business" } as never}
          initialTab="schedule"
          onClose={onClose}
        />
      </QueryClientProvider>,
    );

    expect(
      screen.queryByRole("button", { name: "Assign schedule" }),
    ).toBeNull();
    await userEvent.click(
      screen.getByRole("button", { name: "Choose schedule slots" }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(mocks.assignSchedule).toHaveBeenCalledWith("channel-1", {
        scheduleId: "schedule-1",
        selectionMode: "SUBSET",
        selectedSlotIds: ["slot-1"],
      }),
    );
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(mocks.pushToast).toHaveBeenCalledWith(
      "Channel settings saved",
      "success",
    );
    expect(invalidateQueries).toHaveBeenCalledWith({
      queryKey: ["telegram-publication-schedules"],
    });
    expect(invalidateQueries).toHaveBeenCalledWith({
      queryKey: ["telegram-channel-networks"],
    });
  });

  it("groups channel configuration into icon-labelled tabs and shows the channel avatar", async () => {
    mocks.analyticsSources.mockReset().mockResolvedValue({ sources: [] });
    mocks.updateQuiet.mockReset().mockResolvedValue({});
    mocks.getScheduleAssignment.mockReset().mockResolvedValue(null);
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <ChannelSettingsModal
          channel={
            {
              id: "channel-1",
              title: "Business patterns",
              username: "business_patterns",
              shortDescription: "Business media about practical growth",
              photoUrl: "https://cdn.test/channel.jpg",
              presentationIconId: "icon-1",
              tgStatUrl: "https://tgstat.com/channel/test",
              defaultInviteLinkId: "invite-1",
              publicInviteLinkId: "invite-public",
              botInviteLinkId: "invite-bot",
              broadcastInviteLinkId: "invite-broadcast",
              audienceTransferInviteLinkId: "invite-transfer",
              folderDefaultInviteLinkIds: ["invite-folder"],
              mutualPromotionInviteLinkIds: ["invite-vp"],
              adBaseCpm: 300,
              internalCpm: 200,
              autoSyncEnabled: true,
              preview: {
                sourcesCount: 1,
                systemBotConnection: {
                  connected: true,
                  status: "CONNECTED",
                },
              },
            } as never
          }
          onClose={vi.fn()}
        />
      </QueryClientProvider>,
    );

    expect(screen.getByAltText("Business patterns")).toHaveAttribute(
      "src",
      "https://cdn.test/channel.jpg",
    );
    expect(screen.getByRole("tab", { name: "Appearance" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByLabelText("Appearance URL")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText("80%")).toBeInTheDocument());
    expect(screen.getAllByTitle("Fully configured")).toHaveLength(3);
    expect(screen.getAllByTitle("Partially configured")).toHaveLength(2);
    expect(screen.getByRole("tab", { name: "Schedule" })).toBeInTheDocument();
    expect(
      screen.getAllByRole("tab").map((tab) => tab.getAttribute("aria-label")),
    ).toEqual(["Appearance", "Economics", "Schedule", "Bot", "Sources"]);

    await userEvent.click(screen.getByRole("tab", { name: "Economics" }));
    expect(screen.getByLabelText("Draft CPM")).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Seed" })).not.toBeInTheDocument();
  });

  it("keeps one draft across tabs", async () => {
    mocks.analyticsSources.mockReset().mockResolvedValue({ sources: [] });
    mocks.updateQuiet.mockReset().mockResolvedValue({});
    mocks.getScheduleAssignment.mockReset().mockResolvedValue(null);
    const onClose = vi.fn();
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <ChannelSettingsModal
          channel={
            {
              id: "channel-1",
              title: "Business patterns",
              tgStatUrl: "https://tgstat.com/old",
              adBaseCpm: 300,
              preview: { sourcesCount: 0 },
            } as never
          }
          onClose={onClose}
        />
      </QueryClientProvider>,
    );

    expect(screen.getAllByRole("button", { name: "Save" })).toHaveLength(1);
    const appearanceUrl = screen.getByLabelText("Appearance URL");
    await userEvent.clear(appearanceUrl);
    await userEvent.type(appearanceUrl, "https://tgstat.com/new");

    await userEvent.click(screen.getByRole("tab", { name: "Economics" }));
    const cpm = screen.getByLabelText("Draft CPM");
    await userEvent.clear(cpm);
    await userEvent.type(cpm, "450");
    const internalCpm = screen.getByLabelText("Draft internal CPM");
    await userEvent.type(internalCpm, "175");
    await userEvent.click(screen.getByRole("tab", { name: "Appearance" }));
    expect(screen.getByLabelText("Appearance URL")).toHaveValue(
      "https://tgstat.com/new",
    );

    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mocks.updateQuiet).toHaveBeenCalledOnce());
    expect(mocks.updateQuiet).toHaveBeenCalledWith(
      "channel-1",
      expect.objectContaining({
        tgStatUrl: "https://tgstat.com/new",
        adBaseCpm: 450,
        internalCpm: 175,
      }),
    );
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it("shows one error alert and keeps the modal open", async () => {
    mocks.analyticsSources.mockReset().mockResolvedValue({ sources: [] });
    mocks.updateQuiet.mockReset().mockRejectedValue(new Error("offline"));
    mocks.getScheduleAssignment.mockReset().mockResolvedValue(null);
    const onClose = vi.fn();
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <ChannelSettingsModal
          channel={{ id: "channel-1", title: "Business" } as never}
          onClose={onClose}
        />
      </QueryClientProvider>,
    );

    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(mocks.pushToast).toHaveBeenCalledWith("offline", "error"),
    );
    expect(onClose).not.toHaveBeenCalled();
    expect(
      screen.getByRole("dialog", { name: "Channel settings" }),
    ).toBeVisible();
  });

  it("edits and saves the channel post sync limit from Sources", async () => {
    mocks.analyticsSources.mockReset().mockResolvedValue({ sources: [] });
    mocks.updateQuiet.mockReset().mockResolvedValue({});
    mocks.getScheduleAssignment.mockReset().mockResolvedValue(null);
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <ChannelSettingsModal
          channel={
            {
              id: "channel-1",
              title: "Business patterns",
              postSyncLimit: 250,
              preview: { sourcesCount: 0 },
            } as never
          }
          initialTab="sources"
          onClose={vi.fn()}
        />
      </QueryClientProvider>,
    );

    const input = await screen.findByRole("spinbutton", {
      name: "Posts to sync",
    });
    expect(input).toHaveValue(250);
    expect(input).toHaveAttribute("max", "10000");
    fireEvent.change(input, { target: { value: "750" } });
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(mocks.updateQuiet).toHaveBeenCalledOnce());
    expect(mocks.updateQuiet).toHaveBeenCalledWith(
      "channel-1",
      expect.objectContaining({ postSyncLimit: 750 }),
    );
    for (const field of [
      "syncIncludePublicInfo",
      "syncIncludeInviteLinks",
      "syncIncludeHistoricalPosts",
      "syncIncludePostMetrics",
      "syncIncludeOlderPosts",
      "syncIncludeChannelStats",
      "syncIncludeManagedPosts",
      "syncIncludeAudienceSnapshot",
    ]) {
      expect(mocks.updateQuiet.mock.calls[0][1]).not.toHaveProperty(field);
    }
  });

  it("shows the body loader while saving and keeps the window open with data on error", async () => {
    mocks.analyticsSources.mockReset().mockResolvedValue({ sources: [] });
    mocks.getScheduleAssignment.mockReset().mockResolvedValue(null);
    let reject: (error: Error) => void = () => undefined;
    mocks.updateQuiet
      .mockReset()
      .mockImplementation(() => new Promise((_, rej) => (reject = rej)));
    const onClose = vi.fn();
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <ChannelSettingsModal
          channel={
            { id: "channel-1", title: "Business", tgStatUrl: "" } as never
          }
          onClose={onClose}
        />
      </QueryClientProvider>,
    );
    await userEvent.type(
      screen.getByLabelText("Appearance URL"),
      "https://tgstat.com/x",
    );
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    expect(screen.queryByText(/Saving/)).toBeNull();

    reject(new Error("Boom"));
    await waitFor(() =>
      expect(mocks.pushToast).toHaveBeenCalledWith("Boom", "error"),
    );
    expect(document.querySelector('[aria-busy="true"]')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Appearance URL")).toHaveValue(
      "https://tgstat.com/x",
    );
  });
  it("keeps the loader until the slower schedule request settles after the channel update fails", async () => {
    mocks.analyticsSources.mockReset().mockResolvedValue({ sources: [] });
    mocks.getScheduleAssignment.mockReset().mockResolvedValue(null);
    mocks.updateQuiet.mockReset().mockRejectedValue(new Error("Boom"));
    let resolveSchedule: (value: unknown) => void = () => undefined;
    mocks.assignSchedule
      .mockReset()
      .mockImplementation(() => new Promise((res) => (resolveSchedule = res)));
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <ChannelSettingsModal
          channel={{ id: "channel-1", title: "Business" } as never}
          initialTab="schedule"
          onClose={vi.fn()}
        />
      </QueryClientProvider>,
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Choose schedule slots" }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mocks.updateQuiet).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(mocks.pushToast).not.toHaveBeenCalled();

    resolveSchedule({});
    await waitFor(() =>
      expect(mocks.pushToast).toHaveBeenCalledWith("Boom", "error"),
    );
    expect(document.querySelector('[aria-busy="true"]')).toBeNull();
  });

  it("blocks the parent modal while an embedded invite registration or bot check runs", async () => {
    mocks.analyticsSources.mockReset().mockResolvedValue({ sources: [] });
    mocks.getScheduleAssignment.mockReset().mockResolvedValue(null);
    const onClose = vi.fn();
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <ChannelSettingsModal
          channel={
            { id: "channel-1", title: "Business", tgStatUrl: "" } as never
          }
          onClose={onClose}
        />
      </QueryClientProvider>,
    );

    await userEvent.click(
      screen.getByRole("button", { name: "Start register" }),
    );
    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    await userEvent.click(
      screen.getByRole("button", { name: "Finish register" }),
    );
    expect(document.querySelector('[aria-busy="true"]')).toBeNull();

    await userEvent.click(screen.getByRole("tab", { name: "Bot" }));
    await userEvent.click(screen.getByRole("button", { name: "Start check" }));
    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Finish check" }));
    expect(document.querySelector('[aria-busy="true"]')).toBeNull();
  });
});
