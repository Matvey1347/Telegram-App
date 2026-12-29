import { AxiosError } from "axios";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import type { WorkspaceJob } from "@telegram-system/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { workspaceJobKeys } from "@/lib/query-keys";
import { TestI18nProvider } from "@/test/render-with-i18n";
import { useFileImportJob } from "./use-file-import-job";

const mocks = vi.hoisted(() => ({
  ask: vi.fn(),
  outcome: vi.fn(),
  track: vi.fn(),
  retry: vi.fn(),
  get: vi.fn(),
}));
vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  telegramChannelsApi: { fileImportOutcome: mocks.outcome },
  workspaceJobsApi: { get: mocks.get },
}));
vi.mock("@/providers/workspace-jobs-provider", () => ({
  useWorkspaceJobs: () => ({ track: mocks.track, retry: mocks.retry }),
}));

const job = (changes: object = {}) =>
  ({
    id: "job",
    status: "RUNNING",
    canRetry: false,
    progress: { completed: 0, total: 3, failed: 0 },
    failures: [],
    error: null,
    ...changes,
  }) as unknown as WorkspaceJob;
const partial = job({
  status: "PARTIAL",
  canRetry: true,
  progress: { completed: 2, total: 3, failed: 1 },
  failures: [{ stepKey: "1", error: { code: "FAILED" } }],
});
const rows = ["a", "b", "c"];

function mount() {
  const client = new QueryClient();
  const { result, rerender } = renderHook(
    ({ channelId }) =>
      useFileImportJob<string>(
        channelId,
        mocks.ask,
        "telegram.posts.import.postsError",
      ),
    {
      initialProps: { channelId: "c1" },
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>
          <TestI18nProvider>{children}</TestI18nProvider>
        </QueryClientProvider>
      ),
    },
  );
  /** Sends the rows and ends the job once it runs. */
  const send = async (sent: string[], end?: WorkspaceJob) => {
    let answer!: Promise<unknown>;
    act(() => {
      answer = result.current.run(sent);
    });
    if (end) {
      await waitFor(() => expect(result.current.running).toBeTruthy());
      await act(
        async () =>
          void client.setQueryData(workspaceJobKeys.detail("job"), end),
      );
    }
    return act(() => answer);
  };
  const restart = () =>
    client.removeQueries({ queryKey: workspaceJobKeys.detail("job") });
  return { result, send, restart, rerender };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.ask.mockResolvedValue({ job: job(), replayed: false });
  mocks.retry.mockResolvedValue(job());
  mocks.outcome.mockResolvedValue({ done: [0, 2] });
});

describe("useFileImportJob", () => {
  it("hands the rows to the server and says when all of them are done", async () => {
    const { result, send } = mount();
    const end = await send(rows, job({ status: "SUCCEEDED" }));
    expect(end).toMatchObject({
      status: "SUCCEEDED",
      done: new Set([0, 1, 2]),
    });
    expect(mocks.track).toHaveBeenCalledWith(job());
    expect(mocks.outcome).not.toHaveBeenCalled();
    expect(result.current.busy).toBe(false);
  });

  it("goes on with what is left in the same job", async () => {
    const { send, restart } = mount();
    expect(await send(rows, partial)).toMatchObject({
      done: new Set([0, 2]),
      failed: [{ index: 1, error: { code: "FAILED" } }],
      failedCount: 1,
    });
    restart();
    // `b` was the second row of the file and is the first one now.
    expect(await send(["b"], partial)).toMatchObject({
      done: new Set(),
      failed: [{ index: 0 }],
    });
    expect(mocks.retry).toHaveBeenCalledWith("job");
    expect(mocks.ask).toHaveBeenCalledTimes(1);
  });

  it("sends corrected rows as a new job", async () => {
    const { send, restart } = mount();
    await send(rows, partial);
    restart();
    mocks.outcome.mockResolvedValue({ done: [] });
    await send(["b!"], partial);
    expect(mocks.ask.mock.calls.map(([sent]) => sent)).toEqual([rows, ["b!"]]);
    expect(mocks.retry).not.toHaveBeenCalled();
  });

  it("reads a lost outcome again instead of sending the rows twice", async () => {
    const { result, send } = mount();
    mocks.get.mockResolvedValue(partial);
    mocks.outcome.mockRejectedValueOnce(new Error("Network Error"));
    expect(await send(rows, partial)).toBeNull();
    expect(result.current.error).toMatch(/nothing is imported twice/);
    // The window lets nobody edit these rows; another file may replace them.
    expect(result.current.isUnread(rows)).toBe(true);
    expect(result.current.isUnread(["another"])).toBe(false);
    expect(await send(rows)).toMatchObject({ done: new Set([0, 2]) });
    expect(mocks.ask).toHaveBeenCalledTimes(1);
    expect(mocks.retry).not.toHaveBeenCalled();
    expect(result.current.error).toBe("");
    expect(result.current.isUnread(["b"])).toBe(false);
  });

  it("asks again with the same key when the answer was lost", async () => {
    const { result, send } = mount();
    mocks.ask.mockRejectedValueOnce(new AxiosError("Network Error"));
    expect(await send(rows)).toBeNull();
    expect(result.current.isUnread(rows)).toBe(true);
    await send(rows, partial);
    const [[, first], [, second]] = mocks.ask.mock.calls;
    expect(second).toBe(first);
    expect(result.current.isUnread(rows)).toBe(false);
  });

  it("frees the rows when the server refused them", async () => {
    const { result, send } = mount();
    mocks.ask.mockRejectedValueOnce(
      new AxiosError("failed", undefined, undefined, undefined, {
        status: 409,
        data: { message: "Busy" },
      } as never),
    );
    expect(await send(rows)).toBeNull();
    expect(result.current.isUnread(rows)).toBe(false);
    expect(result.current.error).not.toMatch(/nothing is imported twice/);
  });

  it("stops waiting when another channel is opened", async () => {
    const { result, rerender } = mount();
    let answer!: Promise<unknown>;
    act(() => {
      answer = result.current.run(rows);
    });
    await waitFor(() => expect(result.current.running).toBeTruthy());
    rerender({ channelId: "c2" });
    expect(await act(() => answer)).toBeNull();
    expect(result.current.busy).toBe(false);
    expect(result.current.error).toBe("");
    // Back in the first channel the same rows may already be there.
    rerender({ channelId: "c1" });
    expect(result.current.isUnread(rows)).toBe(true);
  });
});
