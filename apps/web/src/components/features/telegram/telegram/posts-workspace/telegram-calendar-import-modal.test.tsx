import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useState } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { TestI18nProvider } from "@/test/render-with-i18n";
import { TelegramCalendarImportModal } from "./telegram-calendar-import-modal";
import { useTelegramAutomaticPlanner } from "./use-telegram-automatic-planner";

const mocks = vi.hoisted(() => ({ schedule: vi.fn(), toast: vi.fn() }));
vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  telegramChannelsApi: { scheduleManagedPostsBatch: mocks.schedule },
}));
vi.mock("@/providers/toast-provider", () => ({
  useAppToast: () => ({ pushToast: mocks.toast }),
}));
vi.mock(
  "@/components/features/telegram/telegram/channel-import-navigation",
  () => ({ ChannelImportNavigation: () => null }),
);
vi.mock("@/components/features/telegram/telegram/calendar-plan-import", () => ({
  CalendarPlanImport: ({ content }: { content: string }) => (
    <div>{content}</div>
  ),
}));
vi.mock(
  "@/components/features/telegram/telegram/auto-calendar-planner-preview",
  () => ({
    AutoCalendarPlannerPreview: ({
      onScheduleAll,
    }: {
      onScheduleAll: () => void;
    }) => <button onClick={onScheduleAll}>Schedule</button>,
  }),
);
vi.mock("./telegram-calendar-planner-format-settings", () => ({
  TelegramCalendarPlannerFormatSettings: () => null,
}));

const preview = {
  from: "2026-12-20",
  to: "2026-12-20",
  assignments: [{ postId: "post-1", scheduledAt: "2026-12-20T10:00:00Z" }],
  summary: { availableSlots: 1, plannedPosts: 1, unfilledSlots: 0 },
};
function Harness() {
  const [open, setOpen] = useState(true);
  const [busy, setBusy] = useState(false);
  const [plan, setPlan] = useState<typeof preview | null>(preview);
  const [content, setContent] = useState("Original plan");
  const input = {
    channelId: "channel",
    autoPlannerBusy: busy,
    setAutoPlannerBusy: setBusy,
    autoPlannerPreview: plan,
    setAutoPlannerPreview: setPlan,
    autoPlannerPreviewSource: "import",
    setCalendarPlanImportContent: setContent,
    invalidatePlannerCalendar: vi.fn().mockResolvedValue(undefined),
    pushToast: mocks.toast,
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
    importMode: open ? "calendar" : null,
    onImportModeChange: () => setOpen(false),
    calendarPlanImportPosts: [],
    calendarSchedulablePosts: [],
    calendarPlanImportContent: content,
    autoPlannerMode: "import",
    plannerFormatsWithWeights: [],
    plannerFormats: {},
  } as unknown as Parameters<typeof TelegramCalendarImportModal>[0]["model"];
  return <TelegramCalendarImportModal model={model} />;
}
function start() {
  render(
    <TestI18nProvider>
      <Harness />
    </TestI18nProvider>,
  );
  fireEvent.click(screen.getByText("Schedule"));
}
beforeEach(() => vi.resetAllMocks());
it("keeps the import open and shows a modal loader while scheduling, then closes on success with one alert", async () => {
  let finish!: (value: unknown) => void;
  mocks.schedule.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  start();
  expect(screen.getByRole("dialog")).toHaveAttribute("aria-busy", "true");
  expect(screen.getByRole("status")).toBeVisible();
  expect(mocks.toast).not.toHaveBeenCalled();
  await act(async () =>
    finish({
      total: 1,
      successCount: 1,
      failedCount: 0,
      skippedCount: 0,
      results: [{ postId: "post-1", success: true }],
    }),
  );
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  expect(mocks.toast).toHaveBeenCalledTimes(1);
  expect(mocks.toast).toHaveBeenCalledWith(expect.any(String), "success");
});
it("keeps the imported content and preview available after an error", async () => {
  mocks.schedule.mockRejectedValue(new Error("failed"));
  start();
  await waitFor(() =>
    expect(mocks.toast).toHaveBeenCalledWith(expect.any(String), "error"),
  );
  expect(screen.getByRole("dialog")).toBeVisible();
  expect(screen.getByText("Original plan")).toBeVisible();
  expect(screen.getByText("Schedule")).toBeVisible();
});
it("keeps failed assignments available for retry after a partial failure", async () => {
  mocks.schedule.mockResolvedValue({
    total: 1,
    successCount: 0,
    failedCount: 1,
    skippedCount: 0,
    results: [{ postId: "post-1", success: false }],
  });
  start();
  await waitFor(() =>
    expect(mocks.toast).toHaveBeenCalledWith(expect.any(String), "error"),
  );
  expect(screen.getByRole("dialog")).toBeVisible();
  fireEvent.click(screen.getByText("Schedule"));
  await waitFor(() => expect(mocks.schedule).toHaveBeenCalledTimes(2));
});

it("keeps the import body inside the phone-width modal instead of letting its grid column overflow", () => {
  render(
    <TestI18nProvider>
      <Harness />
    </TestI18nProvider>,
  );
  const column = screen.getByText("Schedule").closest(".space-y-4");
  const grid = column?.parentElement;
  expect(grid?.className).toContain("grid-cols-1");
  expect(grid?.className).toContain("min-w-0");
  expect(column?.className).toContain("min-w-0");
});
