import { act, fireEvent, render, screen } from "@testing-library/react";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/react-query";
import type { PropsWithChildren } from "react";
import type { WorkspaceJob } from "@telegram-system/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { workspaceJobKinds } from "@/lib/workspace-job-kinds";
import { ToastProvider } from "./toast-provider";
import {
  useWorkspaceJob,
  useWorkspaceJobs,
  WorkspaceJobsProvider,
} from "./workspace-jobs-provider";

const server = vi.hoisted(() => ({
  active: vi.fn(),
  get: vi.fn(),
  cancel: vi.fn(),
  retry: vi.fn(),
  acknowledge: vi.fn(),
  signedIn: true,
}));

vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  workspaceJobsApi: server,
}));
vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({ isAuthenticated: server.signedIn }),
}));

let sequence = 0;
function job(changes: Partial<WorkspaceJob> = {}): WorkspaceJob {
  const status = changes.status ?? "RUNNING";
  const finished = status !== "RUNNING" && status !== "QUEUED";
  return {
    id: `job-${(sequence += 1)}`,
    kind: "cross_promotion.schedule",
    status,
    progress: { phase: "CREATING_POSTS", completed: 2, total: 5, failed: 0 },
    subject: { type: "CROSS_PROMOTION_PLAN", id: "plan", title: "Spring" },
    failures: [],
    failuresTruncated: false,
    error: null,
    cancelRequested: false,
    canCancel: true,
    canRetry: false,
    nextPollInMs: finished ? null : 2_000,
    createdAt: "2026-12-12T10:00:00.000Z",
    startedAt: "2026-12-12T10:00:01.000Z",
    finishedAt: finished ? "2026-12-12T10:01:00.000Z" : null,
    acknowledgedAt: null,
    ...changes,
  };
}
const at = (current: WorkspaceJob, completed: number): WorkspaceJob => ({
  ...current,
  progress: { ...current.progress, completed },
});

function setVisible(visible: boolean) {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    value: visible ? "visible" : "hidden",
  });
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
}
// The extra moment lets the query cache deliver an answer to its observers.
const wait = async (ms: number) => {
  await act(() => vi.advanceTimersByTimeAsync(ms));
  await act(() => vi.advanceTimersByTimeAsync(10));
};

function Section({ id }: { id?: string }) {
  const { track } = useWorkspaceJobs();
  const { job: current, retry } = useWorkspaceJob(id);
  return (
    <>
      <button type="button" onClick={() => track(job({ id: "admitted" }))}>
        Admit
      </button>
      <button type="button" onClick={() => void retry()}>
        Retry
      </button>
      <span data-testid="state">
        {current ? `${current.status} ${current.progress.completed}` : "none"}
      </span>
    </>
  );
}

async function open(section = <Section />) {
  // The app's cache keeps a job seeded by the list read; the shared test
  // client would collect it before its follower mounts.
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const view = render(section, {
    wrapper: ({ children }: PropsWithChildren) => (
      <QueryClientProvider client={client}>
        <ToastProvider>
          <WorkspaceJobsProvider>{children}</WorkspaceJobsProvider>
        </ToastProvider>
      </QueryClientProvider>
    ),
  });
  await wait(0);
  return view;
}

describe("WorkspaceJobsProvider", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    sequence = 0;
    server.signedIn = true;
    server.active.mockResolvedValue([]);
    server.acknowledge.mockResolvedValue(undefined);
  });
  afterEach(() => {
    setVisible(true);
    vi.useRealTimers();
    vi.resetAllMocks();
    delete workspaceJobKinds["cross_promotion.schedule"];
  });

  it("restores the progress of an unfinished job after a reload and follows it to its outcome", async () => {
    const running = job();
    server.active.mockResolvedValue([running]);
    server.get
      .mockResolvedValueOnce(at(running, 4))
      .mockResolvedValue({
        ...at(job({ status: "SUCCEEDED" }), 5),
        id: running.id,
      });
    const plans = vi.fn().mockResolvedValue("plans");
    workspaceJobKinds["cross_promotion.schedule"] = {
      title: "workspaceJobs.title",
      refresh: () => [["plans"]],
    };
    function Plans() {
      useQuery({ queryKey: ["plans"], queryFn: plans });
      return null;
    }

    await open(<Plans />);
    // Straight from the list read: no extra request for the job itself.
    expect(screen.getByText("workspaceJobs.title · Spring")).toBeVisible();
    expect(
      screen.getByText("workspaceJobs.phase.CREATING_POSTS"),
    ).toBeVisible();
    expect(screen.getByText("2/5")).toBeVisible();
    expect(server.get).not.toHaveBeenCalled();

    await wait(2_000);
    expect(screen.getByText("4/5")).toBeVisible();

    await wait(2_000);
    expect(screen.getByText("workspaceJobs.result.SUCCEEDED")).toBeVisible();
    expect(server.acknowledge).toHaveBeenCalledExactlyOnceWith(running.id);
    // The section's data is read again, after the acknowledgement.
    expect(plans).toHaveBeenCalledTimes(2);
    expect(server.acknowledge.mock.invocationCallOrder[0]).toBeLessThan(
      plans.mock.invocationCallOrder[1],
    );

    // A finished job is never read again.
    await wait(120_000);
    expect(server.get).toHaveBeenCalledTimes(2);
    expect(server.active).toHaveBeenCalledTimes(1);
  });

  it("makes no request from a hidden tab and catches up on return", async () => {
    const running = job();
    server.active.mockResolvedValue([running]);
    server.get.mockResolvedValue(at(running, 3));
    await open();

    setVisible(false);
    await wait(600_000);
    expect(server.get).not.toHaveBeenCalled();
    expect(server.active).toHaveBeenCalledTimes(1);

    setVisible(true);
    await wait(0);
    // One list read for jobs started elsewhere, one read of the job followed.
    expect(server.active).toHaveBeenCalledTimes(2);
    expect(server.get).toHaveBeenCalledTimes(1);
    expect(screen.getByText("3/5")).toBeVisible();
  });

  it("never lets an older list answer step the progress back", async () => {
    const running = job();
    server.active.mockResolvedValue([running]);
    server.get.mockResolvedValue(at(running, 4));
    await open();
    await wait(2_000);
    expect(screen.getByText("4/5")).toBeVisible();

    setVisible(false);
    setVisible(true);
    await wait(0);

    expect(server.active).toHaveBeenCalledTimes(2);
    expect(screen.getByText("4/5")).toBeVisible();
    expect(screen.queryByText("2/5")).toBeNull();
  });

  it("shows once a job that ended while the user was away and acknowledges it", async () => {
    const partial = job({
      status: "PARTIAL",
      progress: { phase: "SAVING", completed: 3, total: 5, failed: 2 },
    });
    server.active.mockResolvedValue([partial]);
    await open();

    expect(screen.getByText("workspaceJobs.result.PARTIAL")).toBeVisible();
    expect(server.acknowledge).toHaveBeenCalledExactlyOnceWith(partial.id);
    expect(server.get).not.toHaveBeenCalled();

    // The list read that raced with the acknowledgement still has it.
    setVisible(false);
    setVisible(true);
    await wait(0);
    expect(server.acknowledge).toHaveBeenCalledTimes(1);
    expect(screen.getAllByText("workspaceJobs.result.PARTIAL")).toHaveLength(1);
  });

  it("holds an outcome that arrives while the tab is hidden until the user is back", async () => {
    const running = job();
    let answer: (value: WorkspaceJob) => void = () => undefined;
    server.active.mockResolvedValue([running]);
    server.get.mockReturnValue(
      new Promise<WorkspaceJob>((resolve) => (answer = resolve)),
    );
    await open();
    await wait(2_000);

    setVisible(false);
    answer({ ...job({ status: "FAILED" }), id: running.id });
    await wait(0);
    expect(server.acknowledge).not.toHaveBeenCalled();

    setVisible(true);
    await wait(0);
    expect(screen.getByText("workspaceJobs.result.FAILED")).toBeVisible();
    expect(server.acknowledge).toHaveBeenCalledTimes(1);
  });

  it("asks the server to stop the job from its toast", async () => {
    const running = job();
    server.active.mockResolvedValue([running]);
    server.get.mockResolvedValue(running);
    server.cancel.mockResolvedValue({ ...running, cancelRequested: true });
    await open();

    fireEvent.click(screen.getByRole("button", { name: "Stop operation" }));
    await wait(0);

    expect(server.cancel).toHaveBeenCalledExactlyOnceWith(running.id);
    expect(screen.getByText("workspaceJobs.stopping")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Stop operation" })).toBeNull();
  });

  it("follows a job admitted in this tab and one retried from a section", async () => {
    const states: Record<string, WorkspaceJob> = {
      failed: job({ id: "failed", status: "FAILED", acknowledgedAt: "seen" }),
      admitted: at(job({ id: "admitted" }), 3),
    };
    server.get.mockImplementation((id: string) => Promise.resolve(states[id]));
    server.retry.mockResolvedValue(job({ id: "failed", status: "QUEUED" }));
    await open(<Section id="failed" />);
    // Seen long ago: a section reads it once, nobody follows it.
    expect(screen.getByTestId("state")).toHaveTextContent("FAILED 2");
    await wait(60_000);
    expect(server.get).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Admit" }));
    await wait(0);
    expect(screen.getByText("2/5")).toBeVisible();
    expect(server.active).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await wait(0);
    expect(screen.getByTestId("state")).toHaveTextContent("QUEUED 2");
    expect(screen.getByText("workspaceJobs.queued")).toBeVisible();

    states.failed = at(job({ id: "failed" }), 4);
    await wait(2_000);
    expect(screen.getByTestId("state")).toHaveTextContent("RUNNING 4");
    expect(screen.getByText("3/5")).toBeVisible();
    expect(screen.getByText("4/5")).toBeVisible();
  });

  it("slows down after a failed read and drops a job that is gone", async () => {
    const running = job();
    server.active.mockResolvedValue([running]);
    server.get.mockRejectedValueOnce(new Error("offline"));
    await open();
    await wait(2_000);
    expect(server.get).toHaveBeenCalledTimes(1);

    await wait(13_000);
    expect(server.get).toHaveBeenCalledTimes(1);

    server.get.mockRejectedValue(
      Object.assign(new Error("gone"), {
        isAxiosError: true,
        response: { status: 404 },
      }),
    );
    await wait(2_000);
    expect(server.get).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("2/5")).toBeNull();

    await wait(120_000);
    expect(server.get).toHaveBeenCalledTimes(2);
    expect(server.acknowledge).not.toHaveBeenCalled();
  });

  it("reads nothing for a signed-out visitor and nothing in idle", async () => {
    server.signedIn = false;
    const view = await open();
    await wait(120_000);
    expect(server.active).not.toHaveBeenCalled();

    server.signedIn = true;
    view.rerender(<Section />);
    await wait(600_000);
    expect(server.active).toHaveBeenCalledTimes(1);
    expect(server.get).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});
