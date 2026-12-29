import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { WorkspaceJob } from "@telegram-system/shared";
import { useState } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { workspaceJobKeys } from "@/lib/query-keys";
import { TestI18nProvider } from "@/test/render-with-i18n";
import { TelegramCalendarImportModal } from "./telegram-calendar-import-modal";
import { useTelegramAutomaticPlanner } from "./use-telegram-automatic-planner";

const mocks = vi.hoisted(() => ({
  schedule: vi.fn(),
  toast: vi.fn(),
  track: vi.fn(),
}));
vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  telegramChannelsApi: { scheduleManagedPostsBatchJob: mocks.schedule },
}));
vi.mock("@/providers/workspace-jobs-provider", () => ({
  useWorkspaceJobs: () => ({ track: mocks.track }),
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
  const [mode, setMode] = useState<string | null>("calendar");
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
    pushToast: mocks.toast,
    t: (key: string) => key,
    localizedApiError: () => "Failed",
  } as unknown as Parameters<typeof useTelegramAutomaticPlanner>[0];
  const planner = useTelegramAutomaticPlanner(input);
  const model = {
    ...input,
    ...planner,
    importMode: mode,
    onImportModeChange: setMode,
    calendarPlanImportPosts: [],
    calendarSchedulablePosts: [],
    calendarPlanImportContent: content,
    autoPlannerMode: "import",
    plannerFormatsWithWeights: [],
    plannerFormats: {},
  } as unknown as Parameters<typeof TelegramCalendarImportModal>[0]["model"];
  return (
    <>
      <output>{String(mode)}</output>
      <button onClick={() => setMode("unified")}>Unified import</button>
      <TelegramCalendarImportModal model={model} />
    </>
  );
}
let client: QueryClient;
const page = () => (
  <QueryClientProvider client={client}>
    <TestI18nProvider>
      <Harness />
    </TestI18nProvider>
  </QueryClientProvider>
);
function start() {
  render(page());
  fireEvent.click(screen.getByText("Schedule"));
}
const job = (changes: Partial<WorkspaceJob> = {}) =>
  ({
    id: "job-1",
    kind: "posts.schedule_batch",
    status: "RUNNING",
    failures: [],
    ...changes,
  }) as WorkspaceJob;
/** What a read of the shared job layer brings. */
const read = (changes: Partial<WorkspaceJob>) =>
  act(async () => {
    client.setQueryData(workspaceJobKeys.detail("job-1"), job(changes));
  });
const accepted = () => waitFor(() => expect(mocks.track).toHaveBeenCalled());

beforeEach(() => {
  vi.resetAllMocks();
  client = new QueryClient();
  mocks.schedule.mockResolvedValue({ job: job(), replayed: false });
});

it("hands the plan to a server job, shows a loader until it ends and then closes", async () => {
  start();
  expect(screen.getByRole("dialog")).toHaveAttribute("aria-busy", "true");
  await accepted();
  expect(mocks.schedule).toHaveBeenCalledWith(
    "channel",
    { items: preview.assignments },
    expect.any(String),
  );
  expect(screen.getByRole("dialog")).toHaveAttribute("aria-busy", "true");

  await read({ status: "SUCCEEDED" });

  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  // The shared job layer tells the outcome.
  expect(mocks.toast).not.toHaveBeenCalled();
});

it("lets the window be closed once the server has the plan, not before", async () => {
  let answer!: (value: unknown) => void;
  mocks.schedule.mockReturnValue(
    new Promise((resolve) => {
      answer = resolve;
    }),
  );
  start();
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.getByRole("dialog")).toBeVisible();

  await act(async () => answer({ job: job(), replayed: false }));
  fireEvent.keyDown(document, { key: "Escape" });

  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
});

it("leaves another import window alone when the job of a closed one ends", async () => {
  start();
  await accepted();
  // The answer is heard a moment before the window learns it may be closed.
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Close dialog" })).toBeEnabled(),
  );
  fireEvent.keyDown(document, { key: "Escape" });
  await waitFor(() =>
    expect(screen.getByRole("status")).toHaveTextContent("null"),
  );
  fireEvent.click(screen.getByText("Unified import"));

  await read({ status: "SUCCEEDED" });

  expect(screen.getByRole("status")).toHaveTextContent("unified");
});

it("keeps the imported content and preview available after a refusal", async () => {
  mocks.schedule.mockRejectedValue(new Error("failed"));
  start();
  await waitFor(() =>
    expect(mocks.toast).toHaveBeenCalledWith(expect.any(String), "error"),
  );
  expect(screen.getByRole("dialog")).toBeVisible();
  expect(screen.getByText("Original plan")).toBeVisible();
  expect(screen.getByText("Schedule")).toBeVisible();
});

it("keeps failed assignments available for another attempt", async () => {
  start();
  await accepted();
  await read({
    status: "FAILED",
    failures: [
      {
        stepKey: "post-1",
        channel: null,
        error: { code: "TELEGRAM_POST_INVALID_SCHEDULE" },
        retryable: true,
      },
    ],
  });
  await waitFor(() =>
    expect(screen.getByRole("dialog")).not.toHaveAttribute("aria-busy", "true"),
  );
  client.clear();
  fireEvent.click(screen.getByText("Schedule"));
  await waitFor(() => expect(mocks.schedule).toHaveBeenCalledTimes(2));
  expect(mocks.schedule.mock.calls[1][1]).toEqual({
    items: preview.assignments,
  });
});

it("keeps the import body inside the phone-width modal instead of letting its grid column overflow", () => {
  render(page());
  const column = screen.getByText("Schedule").closest(".space-y-4");
  const grid = column?.parentElement;
  expect(grid?.className).toContain("grid-cols-1");
  expect(grid?.className).toContain("min-w-0");
  expect(column?.className).toContain("min-w-0");
});
