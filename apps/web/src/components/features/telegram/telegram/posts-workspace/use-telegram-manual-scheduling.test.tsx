import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { WorkspaceJob } from "@telegram-system/shared";
import { type PropsWithChildren, useState } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { workspaceJobKeys } from "@/lib/query-keys";
import { useTelegramManualScheduling } from "./use-telegram-manual-scheduling";

const mocks = vi.hoisted(() => ({
  schedule: vi.fn(),
  track: vi.fn(),
  toast: vi.fn(),
}));
vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  telegramChannelsApi: { scheduleManagedPostsBatchJob: mocks.schedule },
}));
vi.mock("@/providers/workspace-jobs-provider", () => ({
  useWorkspaceJobs: () => ({ track: mocks.track }),
}));

const assignments = ["a", "b"].map((postId, hour) => ({
  postId,
  scheduledAt: `2100-01-01T1${hour}:00:00.000Z`,
}));
const job = (changes: Partial<WorkspaceJob> = {}) =>
  ({
    id: "job-1",
    status: "RUNNING",
    failures: [],
    ...changes,
  }) as WorkspaceJob;

let client: QueryClient;
function open() {
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(
    () => {
      // "c" was picked while the first two were being planned.
      const [selected, setSelected] = useState(["a", "b", "c"]);
      const [busy, setBusy] = useState(false);
      const actions = useTelegramManualScheduling({
        channelId: "channel",
        calendarBatchPlan: { assignments },
        calendarBatchBusy: busy,
        setCalendarBatchBusy: setBusy,
        setCalendarBatchSelectedPostIds: setSelected,
        setCalendarBatchTimeChoiceByPostId: vi.fn(),
        setCalendarBatchCustomTimeByPostId: vi.fn(),
        pushToast: mocks.toast,
        t: (key: string) => key,
        localizedApiError: (error: Error) => error.message,
      } as unknown as Parameters<typeof useTelegramManualScheduling>[0]);
      return { selected, busy, ...actions };
    },
    { wrapper },
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  client = new QueryClient();
  mocks.schedule.mockResolvedValue({ job: job(), replayed: false });
});

it("plans the chosen posts as a server job and keeps selected only what is left", async () => {
  const { result } = open();
  act(() => void result.current.scheduleCalendarBatch());
  await waitFor(() => expect(mocks.track).toHaveBeenCalled());
  expect(mocks.schedule).toHaveBeenCalledWith(
    "channel",
    { items: assignments },
    expect.any(String),
  );
  expect(result.current.busy).toBe(true);

  await act(async () => {
    client.setQueryData(
      workspaceJobKeys.detail("job-1"),
      job({
        status: "PARTIAL",
        failures: [
          {
            stepKey: "b",
            channel: null,
            error: { code: "TELEGRAM_POST_SCHEDULE_IN_PAST" },
            retryable: false,
          },
        ],
      }),
    );
  });

  await waitFor(() => expect(result.current.busy).toBe(false));
  expect(result.current.selected).toEqual(["b", "c"]);
  // The shared job layer tells the outcome.
  expect(mocks.toast).not.toHaveBeenCalled();
});

it("keeps every post selected when the outcome does not name them", async () => {
  const { result } = open();
  act(() => void result.current.scheduleCalendarBatch());
  await waitFor(() => expect(mocks.track).toHaveBeenCalled());
  await act(async () => {
    client.setQueryData(
      workspaceJobKeys.detail("job-1"),
      job({ status: "CANCELLED" }),
    );
  });
  await waitFor(() => expect(result.current.busy).toBe(false));
  expect(result.current.selected).toEqual(["a", "b", "c"]);
});

it("tells why the server refused the batch", async () => {
  mocks.schedule.mockRejectedValue(new Error("Taken"));
  const { result } = open();
  await act(() => result.current.scheduleCalendarBatch());
  expect(mocks.toast).toHaveBeenCalledWith("Taken", "error", 7000);
  expect(result.current.selected).toEqual(["a", "b", "c"]);
});
