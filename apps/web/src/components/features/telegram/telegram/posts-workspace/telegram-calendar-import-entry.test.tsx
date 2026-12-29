import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { telegramChannelsApi } from "@/lib/api";
import { TelegramPostsPageClient } from "./telegram-posts-page-client";

// Real path: page client -> real header button -> importMode -> real workspace -> real calendar window.
// Only data hooks, navigation and heavy sub-views are stubbed.
const navigation = vi.hoisted(() => ({
  params: new URLSearchParams(),
  router: { replace: vi.fn(), push: vi.fn() },
}));

vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { access: { isOwner: true, permissionKeys: [] } } }) }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => navigation.params,
  useRouter: () => navigation.router,
}));
vi.mock("@/providers/i18n-provider", () => ({
  useOptionalI18n: () => undefined,
  useI18n: () => ({
    t: (key: string) => key,
    ensureNamespaces: () => undefined,
    hasNamespaces: () => true,
  }),
}));
vi.mock("@/hooks/use-workspace-timezone", () => ({ useWorkspaceTimezone: () => "UTC" }));
vi.mock("@/components/layout/app-shell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/providers/workspace-jobs-provider", () => ({ useWorkspaceJobs: () => ({ track: vi.fn(), retry: vi.fn() }) }));
vi.mock("@/providers/toast-provider", () => ({
  useAppToast: () => ({ pushToast: vi.fn() }),
}));
vi.mock("@/components/features/telegram/telegram/telegram-time-posts-control", () => ({
  TimePostsControl: () => null,
}));
vi.mock("@/components/features/telegram/telegram/reschedule-channel-posts-button", () => ({
  RescheduleChannelPostsButton: () => null,
}));
vi.mock("@/components/features/telegram/telegram/channel-import-navigation", () => ({
  ChannelImportNavigation: () => null,
}));
vi.mock("@/components/features/telegram/telegram/calendar-plan-import", () => ({
  CalendarPlanImport: ({ content }: { content: string }) => <div>{content}</div>,
}));
vi.mock("@/components/features/telegram/telegram/auto-calendar-planner-preview", () => ({
  AutoCalendarPlannerPreview: () => <div>Planner preview</div>,
}));
vi.mock("@/components/features/telegram/telegram/posts-workspace/telegram-calendar-planner-format-settings", () => ({
  TelegramCalendarPlannerFormatSettings: () => null,
}));
vi.mock("./telegram-post-workspace-lazy-views", () => ({
  TelegramCustomEmojiPacksModal: () => null,
  AiPostingPage: () => null,
  TelegramPostPreview: () => null,
}));
vi.mock("./telegram-post-calendar", () => ({ TelegramPostCalendar: () => null }));
vi.mock("./telegram-managed-post-editor", () => ({ TelegramManagedPostEditor: () => null }));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  telegramChannelsApi: { select: vi.fn(), managedPostsPage: vi.fn() },
}));
// Data hook stub: passes the route's importMode through unchanged, as the real hook does.
vi.mock("./use-telegram-post-workspace", () => ({
  useTelegramPostWorkspace: (props: { importMode: string | null; onImportModeChange: (m: string | null) => void }) => ({
    postView: "editor",
    channelTitle: "Channel",
    channelPhotoUrl: null,
    channelId: "channel",
    t: (key: string) => key,
    locale: "en",
    queryClient: {},
    pushToast: vi.fn(),
    channels: [],
    importMode: props.importMode,
    onImportModeChange: props.onImportModeChange,
    calendarPlanImportPosts: [],
    calendarSchedulablePosts: [],
    calendarPlanImportContent: "Original plan",
    autoPlannerBusy: false,
    autoPlannerPreview: {
      from: "2026-12-20",
      to: "2026-12-20",
      assignments: [{ postId: "post-1", scheduledAt: "2026-12-20T10:00:00Z" }],
      summary: { availableSlots: 1, plannedPosts: 1, unfilledSlots: 0 },
    },
    autoPlannerPreviewSource: "import",
    autoPlannerMode: "import",
    plannerFormatsWithWeights: [],
    plannerFormats: {},
    deletingPlannerFormat: null,
    setDeletingPlannerFormat: vi.fn(),
    deletingPlannerSlotGroup: null,
    setDeletingPlannerSlotGroup: vi.fn(),
    runPlannerMutation: vi.fn(),
    invalidatePlannerCalendar: vi.fn(),
    customEmojiPacksOpen: false,
    customEmojiPacks: {},
    deletingPost: null,
    bulkDeleteOpen: false,
    selectedPosts: [],
    movingPost: null,
    editing: null,
    effectiveCaptionLengthMax: 1024,
    effectiveMessageLengthMax: 4096,
  }),
}));

beforeEach(() => {
  vi.clearAllMocks();
  navigation.params = new URLSearchParams();
  vi.mocked(telegramChannelsApi.select).mockResolvedValue([
    {
      id: "channel",
      title: "Channel",
      isActive: true,
      canPostMessages: true,
      publishingCapabilities: {
        source: null,
        captionLengthMax: 1024,
        messageLengthMax: 4096,
        maxUploadFileSizeMb: null,
        supportsCustomEmoji: false,
        canPublishInlineButtons: false,
        checkedAt: null,
        isFallback: true,
      },
    },
  ] as never);
});

it("opens the real calendar import window from the posts header button", async () => {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TelegramPostsPageClient routeChannelId="channel" routePostView="ai-posting" />
    </QueryClientProvider>,
  );

  fireEvent.click(await screen.findByRole("button", { name: /calendar/i }));
  expect(await screen.findByRole("dialog")).toBeVisible();
  expect(screen.getByText("Original plan")).toBeVisible();
});
