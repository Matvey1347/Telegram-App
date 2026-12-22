import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { TestI18nProvider } from "@/test/render-with-i18n";
import { TelegramPostsHeaderWorkflows } from "../telegram-posts-header-workflows";
import { TelegramCalendarImportModal } from "./telegram-calendar-import-modal";
import { useTelegramAutomaticPlanner } from "./use-telegram-automatic-planner";

// Integration: real header button -> import mode state -> real calendar import window.
vi.mock("@/providers/toast-provider", () => ({
  useAppToast: () => ({ pushToast: vi.fn() }),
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
vi.mock("./telegram-calendar-planner-format-settings", () => ({
  TelegramCalendarPlannerFormatSettings: () => null,
}));
vi.mock("../telegram-time-posts-control", () => ({ TimePostsControl: () => null }));
vi.mock("../reschedule-channel-posts-button", () => ({
  RescheduleChannelPostsButton: () => null,
}));

const channel = {
  id: "channel-1",
  title: "News",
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
};

const preview = {
  from: "2026-12-20",
  to: "2026-12-20",
  assignments: [{ postId: "post-1", scheduledAt: "2026-12-20T10:00:00Z" }],
  summary: { availableSlots: 1, plannedPosts: 1, unfilledSlots: 0 },
};

function PostsHarness() {
  const [importMode, setImportMode] = useState<"unified" | "calendar" | null>(null);
  const [busy, setBusy] = useState(false);
  const [plan, setPlan] = useState<typeof preview | null>(preview);
  const input = {
    channelId: "channel-1",
    autoPlannerBusy: busy,
    setAutoPlannerBusy: setBusy,
    autoPlannerPreview: plan,
    setAutoPlannerPreview: setPlan,
    autoPlannerPreviewSource: "import",
    setCalendarPlanImportContent: vi.fn(),
    invalidatePlannerCalendar: vi.fn().mockResolvedValue(undefined),
    pushToast: vi.fn(),
    t: (key: string) => key,
    localizedApiError: () => "Failed",
    setProgress: vi.fn(),
    clearProgress: vi.fn(),
    locale: "en",
  } as unknown as Parameters<typeof useTelegramAutomaticPlanner>[0];
  const planner = useTelegramAutomaticPlanner(input);
  const model = {
    ...input,
    ...planner,
    importMode,
    onImportModeChange: setImportMode,
    calendarPlanImportPosts: [],
    calendarSchedulablePosts: [],
    calendarPlanImportContent: "Original plan",
    autoPlannerMode: "import",
    plannerFormatsWithWeights: [],
    plannerFormats: {},
  } as unknown as Parameters<typeof TelegramCalendarImportModal>[0]["model"];
  return (
    <>
      <TelegramPostsHeaderWorkflows
        channel={channel as never}
        channels={[channel as never]}
        importMode={importMode as never}
        importTranslationsReady
        onChannelChange={vi.fn()}
        onImportModeChange={setImportMode as never}
      />
      <TelegramCalendarImportModal model={model} />
    </>
  );
}

beforeEach(() => vi.clearAllMocks());

it("opens the real calendar import window from the posts header button", () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TestI18nProvider>
        <PostsHarness />
      </TestI18nProvider>
    </QueryClientProvider>,
  );

  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /calendar/i }));
  expect(screen.getByRole("dialog")).toBeVisible();
  expect(screen.getByText("Original plan")).toBeVisible();
});
