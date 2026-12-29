import { act, fireEvent, render, screen } from "@testing-library/react";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/react-query";
import type { WorkspaceJob } from "@telegram-system/shared";
import type { PropsWithChildren } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { workspaceJobKeys } from "@/lib/query-keys";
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
  user: "author" as string | null,
  workspace: "workspace",
}));

vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  workspaceJobsApi: server,
}));
vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({
    isAuthenticated: Boolean(server.user),
    user: server.user ? { id: server.user } : undefined,
    workspace: { id: server.workspace },
  }),
}));

let sequence = 0;
// Every state the server hands out is written later than the one before.
const written = () =>
  new Date(Date.UTC(2026, 11, 12, 10) + (sequence += 1) * 1_000).toISOString();

function job(changes: Partial<WorkspaceJob> = {}): WorkspaceJob {
  const status = changes.status ?? "RUNNING";
  const finished = status !== "RUNNING" && status !== "QUEUED";
  const updatedAt = written();
  return {
    id: `job-${sequence}`,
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
    createdAt: updatedAt,
    updatedAt,
    startedAt: updatedAt,
    finishedAt: finished ? updatedAt : null,
    acknowledgedAt: null,
    ...changes,
  };
}
const later = (
  current: WorkspaceJob,
  changes: Partial<WorkspaceJob>,
): WorkspaceJob => ({ ...current, ...changes, updatedAt: written() });
const at = (current: WorkspaceJob, completed: number) =>
  later(current, { progress: { ...current.progress, completed } });
const ended = (current: WorkspaceJob, status: WorkspaceJob["status"]) =>
  later(current, { status, nextPollInMs: null, finishedAt: written() });
const never = new Promise<WorkspaceJob>(() => undefined);
const httpError = (status: number) =>
  Object.assign(new Error(`HTTP ${status}`), {
    isAxiosError: true,
    response: { status },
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
const away = async (ms: number) => {
  setVisible(false);
  await wait(ms);
  setVisible(true);
  await wait(0);
};

function Section({ id }: { id?: string }) {
  const { track } = useWorkspaceJobs();
  const { job: current, retry } = useWorkspaceJob(id);
  return (
    <>
      <button type="button" onClick={() => track(job({ id: "admitted" }))}>
        Admit
      </button>
      <button type="button" onClick={() => void retry?.()}>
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
  return { ...view, client };
}

describe("WorkspaceJobsProvider", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    sequence = 0;
    server.user = "author";
    server.workspace = "workspace";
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
      .mockResolvedValue(ended(at(running, 5), "SUCCEEDED"));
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

  it("does not read the list again when the user is back within half a minute", async () => {
    await open();
    await away(20_000);
    expect(server.active).toHaveBeenCalledTimes(1);
    await away(20_000);
    expect(server.active).toHaveBeenCalledTimes(2);
  });

  it("never lets an older answer step the progress back", async () => {
    const running = job();
    const further = at(running, 4);
    server.active.mockResolvedValue([running]);
    server.get.mockResolvedValueOnce(further).mockReturnValue(never);
    await open();
    await wait(2_000);
    expect(screen.getByText("4/5")).toBeVisible();

    // The list answers with what it saw before that read.
    await away(60_000);
    expect(server.active).toHaveBeenCalledTimes(2);
    expect(screen.getByText("4/5")).toBeVisible();
    expect(screen.queryByText("2/5")).toBeNull();
  });

  it("follows a job retried elsewhere although its old outcome is cached", async () => {
    const failed = job({ status: "FAILED", acknowledgedAt: "seen" });
    const retried = later(failed, {
      status: "QUEUED",
      nextPollInMs: 2_000,
      finishedAt: null,
      acknowledgedAt: null,
    });
    server.get.mockResolvedValueOnce(failed).mockResolvedValue(at(retried, 3));
    await open(<Section id={failed.id} />);
    expect(screen.getByTestId("state")).toHaveTextContent("FAILED 2");

    server.active.mockResolvedValue([retried]);
    await away(60_000);

    expect(screen.queryByText("workspaceJobs.result.FAILED")).toBeNull();
    expect(server.acknowledge).not.toHaveBeenCalled();
    expect(screen.getByText("workspaceJobs.title · Spring")).toBeVisible();
    await wait(2_000);
    expect(screen.getByTestId("state")).toHaveTextContent("QUEUED 3");
    expect(screen.getByText("3/5")).toBeVisible();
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
  });

  it("names the first post that was refused and says why", async () => {
    const partial = job({
      status: "PARTIAL",
      failures: [
        {
          stepKey: "p1",
          title: "Morning news",
          channel: null,
          error: { code: "TELEGRAM_POST_SCHEDULE_IN_PAST" },
          retryable: false,
        },
      ],
    });
    server.active.mockResolvedValue([partial]);
    await open();
    expect(
      screen.getByText(/Morning news: telegramPosts\.errors\.scheduleInPast/),
    ).toBeVisible();
  });

  it("sends a lost acknowledgement again without showing the outcome twice", async () => {
    const failed = job({ status: "FAILED" });
    server.active.mockResolvedValue([failed]);
    server.get.mockResolvedValue(failed);
    server.acknowledge.mockRejectedValueOnce(new Error("offline"));
    await open();
    expect(screen.getByText("workspaceJobs.result.FAILED")).toBeVisible();

    // The toast has gone by now; the server still lists the job as unseen.
    await away(60_000);
    expect(server.acknowledge).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("workspaceJobs.result.FAILED")).toBeNull();

    server.active.mockResolvedValue([]);
    await away(60_000);
    expect(server.acknowledge).toHaveBeenCalledTimes(2);
  });

  it("stays silent about an outcome another tab has already acknowledged", async () => {
    const running = job();
    server.active.mockResolvedValue([running]);
    server.get.mockResolvedValue(
      later(ended(running, "FAILED"), { acknowledgedAt: "seen" }),
    );
    await open();
    await wait(2_000);

    expect(screen.queryByText("workspaceJobs.result.FAILED")).toBeNull();
    expect(screen.queryByText("2/5")).toBeNull();
    expect(server.acknowledge).not.toHaveBeenCalled();
    await wait(60_000);
    expect(server.get).toHaveBeenCalledTimes(1);
  });

  it("refreshes the section when another tab acknowledged a followed job", async () => {
    const running = job({ kind: "cross_promotion.schedule" });
    server.active.mockResolvedValue([running]);
    server.get.mockResolvedValue(
      later(ended(running, "SUCCEEDED"), { acknowledgedAt: "seen" }),
    );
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
    await wait(2_000);

    expect(plans).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("workspaceJobs.result.SUCCEEDED")).toBeNull();
    expect(server.acknowledge).not.toHaveBeenCalled();
  });

  it("keeps following a restored job when the active list drops it before its outcome arrives", async () => {
    const running = job();
    server.active.mockResolvedValueOnce([running]).mockResolvedValue([]);
    let answer: (value: WorkspaceJob) => void = () => undefined;
    server.get.mockReturnValue(
      new Promise<WorkspaceJob>((resolve) => (answer = resolve)),
    );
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
    await away(60_000);
    answer(later(ended(running, "SUCCEEDED"), { acknowledgedAt: "seen" }));
    await wait(0);

    expect(plans).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("workspaceJobs.result.SUCCEEDED")).toBeNull();
    expect(server.acknowledge).not.toHaveBeenCalled();
  });

  it("keeps following a job restored during a workspace switch", async () => {
    const running = job();
    server.active
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([running])
      .mockResolvedValue([]);
    let answer: (value: WorkspaceJob) => void = () => undefined;
    server.get.mockReturnValue(
      new Promise<WorkspaceJob>((resolve) => (answer = resolve)),
    );
    const plans = vi.fn().mockResolvedValue("plans");
    workspaceJobKinds["cross_promotion.schedule"] = {
      title: "workspaceJobs.title",
      refresh: () => [["plans"]],
    };
    function Plans() {
      useQuery({ queryKey: ["plans"], queryFn: plans });
      return null;
    }
    const view = await open(<Plans />);
    await act(() =>
      view.client.resetQueries({ queryKey: workspaceJobKeys.active() }),
    );
    await wait(0);
    server.workspace = "other";
    view.rerender(<Plans />);
    await wait(0);
    await away(60_000);
    answer(later(ended(running, "SUCCEEDED"), { acknowledgedAt: "seen" }));
    await wait(0);

    expect(plans).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("workspaceJobs.result.SUCCEEDED")).toBeNull();
    expect(server.acknowledge).not.toHaveBeenCalled();
  });

  it("keeps following a job retried while its outcome was being acknowledged", async () => {
    const failed = job({ status: "FAILED", canRetry: true });
    const retried = later(failed, {
      status: "QUEUED",
      nextPollInMs: 2_000,
      finishedAt: null,
    });
    let acknowledged: () => void = () => undefined;
    server.active.mockResolvedValue([failed]);
    server.acknowledge.mockReturnValue(
      new Promise<void>((resolve) => (acknowledged = resolve)),
    );
    server.retry.mockResolvedValue(retried);
    // The section's own first read, then the reads of the retried job.
    server.get
      .mockResolvedValueOnce(failed)
      .mockResolvedValue(at(later(retried, { status: "RUNNING" }), 3));
    await open(<Section id={failed.id} />);
    expect(screen.getByText("workspaceJobs.result.FAILED")).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await wait(0);
    acknowledged();
    await wait(2_000);

    expect(server.get).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId("state")).toHaveTextContent("RUNNING 3");
    expect(screen.getByText("3/5")).toBeVisible();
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
    answer(ended(running, "FAILED"));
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
    server.cancel.mockResolvedValue(later(running, { cancelRequested: true }));
    // A read answered by the server before the cancel, arriving after it.
    server.get.mockResolvedValue(running);
    await open();

    fireEvent.click(screen.getByRole("button", { name: "Stop operation" }));
    await wait(0);
    expect(server.cancel).toHaveBeenCalledExactlyOnceWith(running.id);
    expect(screen.getByText("workspaceJobs.stopping")).toBeVisible();

    await wait(2_000);
    expect(server.get).toHaveBeenCalledTimes(1);
    expect(screen.getByText("workspaceJobs.stopping")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Stop operation" })).toBeNull();
  });

  it("says so when the stop request fails, unless the job is already ending", async () => {
    const running = job();
    server.active.mockResolvedValue([running]);
    server.get.mockResolvedValueOnce(at(running, 3)).mockReturnValue(never);
    server.cancel.mockRejectedValueOnce(httpError(409));
    await open();

    fireEvent.click(screen.getByRole("button", { name: "Stop operation" }));
    await wait(0);
    expect(screen.queryByText("common.error.generic")).toBeNull();

    // The job is still there on the next read, with its stop button.
    await wait(2_000);
    server.cancel.mockRejectedValueOnce(httpError(503));
    fireEvent.click(screen.getByRole("button", { name: "Stop operation" }));
    await wait(0);
    expect(screen.getByText("common.error.generic")).toBeVisible();
  });

  it("follows a job admitted in this tab and one retried from a section", async () => {
    const failed = job({
      id: "failed",
      status: "FAILED",
      acknowledgedAt: "seen",
    });
    const states: Record<string, WorkspaceJob> = { failed };
    server.get.mockImplementation((id: string) => Promise.resolve(states[id]));
    await open(<Section id="failed" />);
    // Seen long ago: a section reads it once, nobody follows it.
    expect(screen.getByTestId("state")).toHaveTextContent("FAILED 2");
    await wait(60_000);
    expect(server.get).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("workspaceJobs.result.FAILED")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Admit" }));
    // Shown at once, from the admission answer.
    expect(screen.getByText("2/5")).toBeVisible();
    expect(server.active).toHaveBeenCalledTimes(1);
    expect(server.get).toHaveBeenCalledTimes(1);

    const retried = later(failed, {
      status: "QUEUED",
      nextPollInMs: 2_000,
      finishedAt: null,
      acknowledgedAt: null,
    });
    server.retry.mockResolvedValue(retried);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await wait(0);
    expect(screen.getByTestId("state")).toHaveTextContent("QUEUED 2");
    expect(screen.getByText("workspaceJobs.queued")).toBeVisible();

    states.admitted = at(job({ id: "admitted" }), 3);
    states.failed = at(later(retried, { status: "RUNNING" }), 4);
    await wait(2_000);
    expect(screen.getByTestId("state")).toHaveTextContent("RUNNING 4");
    expect(screen.getByText("3/5")).toBeVisible();
    expect(screen.getByText("4/5")).toBeVisible();
  });

  it("shows a card the progress of another member's job and refreshes the section at its end, saying nothing", async () => {
    const theirs = job({ id: "theirs", canCancel: false });
    server.get
      .mockResolvedValueOnce(theirs)
      .mockResolvedValueOnce(at(theirs, 4))
      .mockResolvedValue(ended(at(theirs, 5), "SUCCEEDED"));
    const plans = vi.fn().mockResolvedValue("plans");
    workspaceJobKinds["cross_promotion.schedule"] = {
      title: "workspaceJobs.title",
      refresh: () => [["plans"]],
    };
    function Card() {
      useQuery({ queryKey: ["plans"], queryFn: plans });
      const { job: watched } = useWorkspaceJob("theirs", { watch: true });
      return (
        <span data-testid="card">
          {watched ? `${watched.status} ${watched.progress.completed}` : "none"}
        </span>
      );
    }

    await open(<Card />);
    expect(screen.getByTestId("card")).toHaveTextContent("RUNNING 2");

    await wait(2_000);
    expect(screen.getByTestId("card")).toHaveTextContent("RUNNING 4");
    // The job belongs to someone else: no toast of its progress here.
    expect(screen.queryByText("workspaceJobs.title · Spring")).toBeNull();

    await wait(2_000);
    expect(screen.getByTestId("card")).toHaveTextContent("SUCCEEDED 5");
    expect(plans).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("workspaceJobs.result.SUCCEEDED")).toBeNull();
    // Only its author confirms having seen the outcome.
    expect(server.acknowledge).not.toHaveBeenCalled();

    // A finished job is not read again, even on a return to the tab, and the
    // section is not refreshed twice.
    await wait(120_000);
    await away(60_000);
    expect(server.get).toHaveBeenCalledTimes(3);
    expect(plans).toHaveBeenCalledTimes(2);
  });

  it("stops reading a watched job once no card shows it", async () => {
    const theirs = job({ id: "theirs" });
    server.get.mockResolvedValue(theirs);
    function Card() {
      useWorkspaceJob("theirs", { watch: true });
      return null;
    }
    function Page({ cards }: { cards: number }) {
      return (
        <>
          {Array.from({ length: cards }, (_, index) => (
            <Card key={index} />
          ))}
        </>
      );
    }

    const view = await open(<Page cards={2} />);
    await wait(2_000);
    // Two cards of one job share a single reader.
    expect(server.get).toHaveBeenCalledTimes(2);

    view.rerender(<Page cards={1} />);
    await wait(2_000);
    expect(server.get).toHaveBeenCalledTimes(3);

    view.rerender(<Page cards={0} />);
    await wait(120_000);
    expect(server.get).toHaveBeenCalledTimes(3);
  });

  it("announces the user's own job as usual when a card watches it too", async () => {
    const mine = job({ id: "mine" });
    server.active.mockResolvedValue([mine]);
    // The card reads the job once; the provider then polls it for both.
    server.get
      .mockResolvedValueOnce(mine)
      .mockResolvedValue(ended(at(mine, 5), "SUCCEEDED"));
    const plans = vi.fn().mockResolvedValue("plans");
    workspaceJobKinds["cross_promotion.schedule"] = {
      title: "workspaceJobs.title",
      refresh: () => [["plans"]],
    };
    function Card() {
      useQuery({ queryKey: ["plans"], queryFn: plans });
      useWorkspaceJob("mine", { watch: true });
      return null;
    }

    await open(<Card />);
    expect(screen.getByText("2/5")).toBeVisible();

    await wait(2_000);
    expect(screen.getByText("workspaceJobs.result.SUCCEEDED")).toBeVisible();
    expect(server.acknowledge).toHaveBeenCalledExactlyOnceWith("mine");
    expect(server.get).toHaveBeenCalledTimes(2);
    // One follower, so the section is refreshed once.
    await wait(1_000);
    expect(plans).toHaveBeenCalledTimes(2);
  });

  it("tells the author the outcome of a job that a card began to watch before the list arrived", async () => {
    const mine = ended(job({ id: "mine" }), "SUCCEEDED");
    let listed!: (jobs: WorkspaceJob[]) => void;
    server.active.mockReturnValue(
      new Promise<WorkspaceJob[]>((resolve) => (listed = resolve)),
    );
    server.get.mockResolvedValue(mine);
    function Card() {
      useWorkspaceJob("mine", { watch: true });
      return null;
    }

    await open(<Card />);
    expect(screen.queryByText("workspaceJobs.result.SUCCEEDED")).toBeNull();

    await act(async () => {
      listed([mine]);
      await vi.advanceTimersByTimeAsync(10);
    });
    await wait(0);
    expect(screen.getByText("workspaceJobs.result.SUCCEEDED")).toBeVisible();
    expect(server.acknowledge).toHaveBeenCalledExactlyOnceWith("mine");
  });

  it("follows a job again for a card that returns after the job was retried", async () => {
    const theirs = job({ id: "theirs" });
    const failed = ended(theirs, "FAILED");
    const retried = later(failed, {
      status: "RUNNING",
      nextPollInMs: 2_000,
      finishedAt: null,
    });
    server.get
      .mockResolvedValueOnce(theirs)
      .mockResolvedValueOnce(failed)
      .mockResolvedValueOnce(retried)
      .mockResolvedValueOnce(at(retried, 4))
      .mockResolvedValue(ended(at(retried, 5), "SUCCEEDED"));
    const plans = vi.fn().mockResolvedValue("plans");
    workspaceJobKinds["cross_promotion.schedule"] = {
      title: "workspaceJobs.title",
      refresh: () => [["plans"]],
    };
    function Card() {
      const { job: watched } = useWorkspaceJob("theirs", { watch: true });
      return (
        <span data-testid="card">
          {watched ? `${watched.status} ${watched.progress.completed}` : "none"}
        </span>
      );
    }
    function Page({ busy }: { busy: boolean }) {
      useQuery({ queryKey: ["plans"], queryFn: plans });
      return busy ? <Card /> : null;
    }

    const view = await open(<Page busy />);
    await wait(2_000);
    expect(screen.getByTestId("card")).toHaveTextContent("FAILED 2");
    expect(plans).toHaveBeenCalledTimes(2);

    // The refreshed list no longer names the job, until its author retries.
    view.rerender(<Page busy={false} />);
    await wait(5_000);
    view.rerender(<Page busy />);
    await wait(0);
    expect(screen.getByTestId("card")).toHaveTextContent("RUNNING 2");

    await wait(2_000);
    expect(screen.getByTestId("card")).toHaveTextContent("RUNNING 4");
    await wait(2_000);
    expect(screen.getByTestId("card")).toHaveTextContent("SUCCEEDED 5");
    expect(plans).toHaveBeenCalledTimes(3);
    expect(server.acknowledge).not.toHaveBeenCalled();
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

    server.get.mockRejectedValue(httpError(404));
    await wait(2_000);
    expect(server.get).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("2/5")).toBeNull();

    await wait(120_000);
    expect(server.get).toHaveBeenCalledTimes(2);
    expect(server.acknowledge).not.toHaveBeenCalled();
  });

  it("stops following when the user signs out or changes the workspace", async () => {
    const running = job();
    server.active.mockResolvedValue([running]);
    server.get.mockResolvedValue(running);
    const view = await open();
    fireEvent.click(screen.getByRole("button", { name: "Admit" }));
    expect(screen.getAllByText("2/5")).toHaveLength(2);

    // Another workspace: its list is read, the old jobs answer 404 once.
    server.active.mockResolvedValue([]);
    server.get.mockRejectedValue(httpError(404));
    await act(() =>
      view.client.resetQueries({ queryKey: workspaceJobKeys.all }),
    );
    await wait(0);
    expect(screen.queryByText("2/5")).toBeNull();
    const reads = server.get.mock.calls.length;
    await wait(60_000);
    expect(server.get).toHaveBeenCalledTimes(reads);

    fireEvent.click(screen.getByRole("button", { name: "Admit" }));
    expect(screen.getByText("2/5")).toBeVisible();
    server.user = null;
    view.rerender(<Section />);
    await wait(60_000);
    expect(screen.queryByText("2/5")).toBeNull();
    expect(server.get).toHaveBeenCalledTimes(reads);

    // The next user of this tab does not inherit what was admitted here.
    server.user = "colleague";
    view.rerender(<Section />);
    await wait(60_000);
    expect(screen.queryByText("2/5")).toBeNull();
    expect(server.get).toHaveBeenCalledTimes(reads);
  });

  it("reads nothing for a signed-out visitor and nothing in idle", async () => {
    server.user = null;
    const view = await open();
    await wait(120_000);
    expect(server.active).not.toHaveBeenCalled();

    server.user = "author";
    view.rerender(<Section />);
    await wait(600_000);
    expect(server.active).toHaveBeenCalledTimes(1);
    expect(server.get).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});
