import { render, screen } from "@testing-library/react";
import type {
  WorkspaceJob,
  WorkspaceJobSummary,
} from "@telegram-system/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WorkspaceJobProgress } from "./workspace-job-progress";

const followed = vi.hoisted(() => ({
  job: null as WorkspaceJob | null,
  read: vi.fn(),
}));
vi.mock("@/providers/workspace-jobs-provider", () => ({
  useWorkspaceJob: (...args: unknown[]) => {
    followed.read(...args);
    return { job: followed.job };
  },
}));

const summary = (
  completed: number,
  status: WorkspaceJobSummary["status"] = "RUNNING",
): WorkspaceJobSummary => ({
  id: `job-${Math.random().toString(36).slice(2)}`,
  kind: "cross_promotion.schedule",
  status,
  progress: { phase: "CREATING_POSTS", completed, total: 5, failed: 0 },
});
const polled = (
  from: WorkspaceJobSummary,
  change: Partial<WorkspaceJob> = {},
): WorkspaceJob =>
  ({ ...from, cancelRequested: false, ...change }) as WorkspaceJob;

const bar = () => screen.getByRole("progressbar");

describe("WorkspaceJobProgress", () => {
  beforeEach(() => {
    followed.job = null;
    followed.read.mockReset();
  });

  it("shows the progress read with the list and asks the provider to follow the job quietly", () => {
    const listed = summary(2);
    render(<WorkspaceJobProgress summary={listed} />);

    expect(bar()).toHaveAccessibleName("workspaceJobs.phase.CREATING_POSTS");
    expect(bar()).toHaveAttribute("aria-valuetext", "2 / 5");
    expect(bar()).toHaveAttribute("aria-valuenow", "2");
    expect(bar()).toHaveAttribute("aria-valuemax", "5");
    expect(screen.getByText("2 / 5")).toBeVisible();
    // It changes with every poll: a live region would be read out each time.
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(followed.read).toHaveBeenCalledWith(listed.id, { watch: true });
  });

  it("moves on with every poll of the job", () => {
    const listed = summary(2);
    followed.job = polled(listed, {
      progress: { phase: "SCHEDULING", completed: 4, total: 5, failed: 0 },
    });
    render(<WorkspaceJobProgress summary={listed} />);

    expect(bar()).toHaveAccessibleName("workspaceJobs.phase.SCHEDULING");
    expect(bar()).toHaveAttribute("aria-valuetext", "4 / 5");
  });

  it("does not step back when the list was read after the last poll", () => {
    const listed = summary(4);
    followed.job = polled(summary(3));
    render(<WorkspaceJobProgress summary={listed} />);

    expect(bar()).toHaveAttribute("aria-valuetext", "4 / 5");
  });

  it("says that a job waits in the queue or is being stopped", () => {
    const waiting = summary(0, "QUEUED");
    const { rerender } = render(<WorkspaceJobProgress summary={waiting} />);
    expect(bar()).toHaveAccessibleName("workspaceJobs.queued");

    const running = summary(1);
    followed.job = polled(running, { cancelRequested: true });
    rerender(<WorkspaceJobProgress summary={running} />);
    expect(bar()).toHaveAccessibleName("workspaceJobs.stopping");
  });

  it("shows nothing once the job has ended, while the list is being read again", () => {
    const listed = summary(4);
    followed.job = polled(listed, {
      status: "PARTIAL",
      progress: { phase: "SAVING", completed: 5, total: 5, failed: 1 },
    });
    render(<WorkspaceJobProgress summary={listed} />);

    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
  });
});
