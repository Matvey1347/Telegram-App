import { renderHook } from "@testing-library/react";
import type {
  CreateCrossPromotionPlanPayload,
  WorkspaceJob,
} from "@telegram-system/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { crossPromotionPlansApi } from "@/lib/features/growth/cross-promotion-plans-api";
import {
  useCrossPromotionRescheduleJob,
  useCrossPromotionPublishNowJob,
  useCrossPromotionPublishPublicationNowJob,
  useCrossPromotionRemovalJob,
  useCrossPromotionResumeJob,
  useCrossPromotionScheduleJob,
} from "./use-cross-promotion-schedule-job";

const track = vi.hoisted(() => vi.fn());
vi.mock("@/providers/workspace-jobs-provider", () => ({
  useWorkspaceJobs: () => ({ track }),
}));

const form = (title: string) =>
  ({ title, publisherChannelIds: ["mine"] }) as CreateCrossPromotionPlanPayload;
const admitted = (id: string) => ({
  job: { id } as WorkspaceJob,
  replayed: false,
});
const failure = (status?: number, message?: string) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    response: status ? { status, data: { message } } : undefined,
  });
const keys = (scheduleJob: { mock: { calls: unknown[][] } }) =>
  scheduleJob.mock.calls.map(([, key]) => key as string);

describe("useCrossPromotionScheduleJob", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    track.mockReset();
  });

  it("starts the job of a new plan and hands it to the shared job layer", async () => {
    const scheduleJob = vi
      .spyOn(crossPromotionPlansApi, "scheduleJob")
      .mockResolvedValue(admitted("job-1"));
    const { result } = renderHook(() => useCrossPromotionScheduleJob());

    await expect(result.current(form("Spring"))).resolves.toEqual({
      id: "job-1",
    });

    expect(scheduleJob).toHaveBeenCalledExactlyOnceWith(
      form("Spring"),
      expect.stringMatching(/^[A-Za-z0-9_-]{8,64}$/),
    );
    expect(track).toHaveBeenCalledExactlyOnceWith({ id: "job-1" });
  });

  it("repeats a submit whose answer was lost under the same key, so no second plan is created", async () => {
    const scheduleJob = vi
      .spyOn(crossPromotionPlansApi, "scheduleJob")
      .mockRejectedValueOnce(failure())
      // A gateway error says nothing about what the server has saved.
      .mockRejectedValueOnce(failure(502, "Bad gateway"))
      .mockResolvedValue(admitted("job-1"));
    const { result, rerender } = renderHook(() =>
      useCrossPromotionScheduleJob(),
    );

    await expect(result.current(form("Spring"))).rejects.toThrow(
      /server|connect|try again/i,
    );
    await expect(result.current(form("Spring"))).rejects.toThrow();
    expect(track).not.toHaveBeenCalled();
    rerender();
    await result.current(form("Spring"));

    const [first, second, third] = keys(scheduleJob);
    expect([second, third]).toEqual([first, first]);
    expect(track).toHaveBeenCalledExactlyOnceWith({ id: "job-1" });
  });

  it("keeps the key of each unanswered form, also when another form was sent in between", async () => {
    const scheduleJob = vi
      .spyOn(crossPromotionPlansApi, "scheduleJob")
      .mockRejectedValueOnce(failure())
      .mockRejectedValueOnce(failure())
      .mockResolvedValue(admitted("job-1"));
    const { result } = renderHook(() => useCrossPromotionScheduleJob());

    await expect(result.current(form("Spring"))).rejects.toThrow();
    await expect(result.current(form("Summer"))).rejects.toThrow();
    await result.current(form("Spring"));

    const [spring, summer, springAgain] = keys(scheduleJob);
    // The server refuses a key reused for another body.
    expect(summer).not.toBe(spring);
    expect(springAgain).toBe(spring);
  });

  it("tells the form the server's reason and forgets the key of a refused submit", async () => {
    const scheduleJob = vi
      .spyOn(crossPromotionPlansApi, "scheduleJob")
      .mockRejectedValueOnce(
        failure(400, "Schedule date must be in the future"),
      )
      .mockResolvedValue(admitted("job-1"));
    const { result } = renderHook(() => useCrossPromotionScheduleJob());

    await expect(result.current(form("Spring"))).rejects.toThrow(
      "Schedule date must be in the future",
    );
    await result.current(form("Spring"));

    // A refusal saved nothing: the next attempt is a request of its own.
    const [first, second] = keys(scheduleJob);
    expect(second).not.toBe(first);
  });

  it("does not keep the key of an accepted submit: the same form sent again is a new plan", async () => {
    const scheduleJob = vi
      .spyOn(crossPromotionPlansApi, "scheduleJob")
      .mockResolvedValueOnce(admitted("job-1"))
      .mockResolvedValue(admitted("job-2"));
    const { result } = renderHook(() => useCrossPromotionScheduleJob());

    await result.current(form("Spring"));
    await result.current(form("Spring"));

    const [first, second] = keys(scheduleJob);
    expect(second).not.toBe(first);
    expect(track).toHaveBeenCalledTimes(2);
  });
});

describe("useCrossPromotionResumeJob", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    track.mockReset();
  });

  it("starts the job of a saved draft and hands it to the shared job layer", async () => {
    const resumeJob = vi
      .spyOn(crossPromotionPlansApi, "resumeJob")
      .mockResolvedValue(admitted("job-2"));
    const { result } = renderHook(() => useCrossPromotionResumeJob());

    await expect(result.current("plan-1")).resolves.toEqual({ id: "job-2" });

    expect(resumeJob).toHaveBeenCalledExactlyOnceWith(
      "plan-1",
      expect.stringMatching(/^[A-Za-z0-9_-]{8,64}$/),
    );
    expect(track).toHaveBeenCalledExactlyOnceWith({ id: "job-2" });
  });

  // A second key would be refused as "another job is running" although the
  // first request did start the job.
  it("repeats a request whose answer was lost under the same key, and each plan has its own", async () => {
    const resumeJob = vi
      .spyOn(crossPromotionPlansApi, "resumeJob")
      .mockRejectedValueOnce(failure())
      .mockResolvedValue(admitted("job-2"));
    const { result } = renderHook(() => useCrossPromotionResumeJob());

    await expect(result.current("plan-1")).rejects.toThrow();
    await result.current("plan-2");
    await result.current("plan-1");

    const [lost, other, repeated] = keys(resumeJob);
    expect(repeated).toBe(lost);
    expect(other).not.toBe(lost);
    // Answered: the next press on the same plan is a new request.
    await result.current("plan-1");
    expect(keys(resumeJob)[3]).not.toBe(lost);
  });

  // The plan is still a draft with posts missing: the same job again would
  // create nothing, and the button would look dead.
  it("asks for a new attempt when the job of a lost answer has ended meanwhile", async () => {
    const ended = {
      job: { id: "job-2", status: "PARTIAL" } as WorkspaceJob,
      replayed: true,
    };
    const next = {
      job: { id: "job-3", status: "QUEUED" } as WorkspaceJob,
      replayed: false,
    };
    const resumeJob = vi
      .spyOn(crossPromotionPlansApi, "resumeJob")
      .mockRejectedValueOnce(failure())
      .mockResolvedValueOnce(ended)
      .mockResolvedValueOnce(next);
    const { result } = renderHook(() => useCrossPromotionResumeJob());
    await expect(result.current("plan-1")).rejects.toThrow();

    await expect(result.current("plan-1")).resolves.toEqual(next.job);

    const [lost, repeated, fresh] = keys(resumeJob);
    expect(repeated).toBe(lost);
    expect(fresh).not.toBe(lost);
    expect(track).toHaveBeenCalledExactlyOnceWith(next.job);
  });

  it("joins the job of a lost answer while it is still at work", async () => {
    const running = {
      job: { id: "job-2", status: "RUNNING" } as WorkspaceJob,
      replayed: true,
    };
    const resumeJob = vi
      .spyOn(crossPromotionPlansApi, "resumeJob")
      .mockRejectedValueOnce(failure())
      .mockResolvedValueOnce(running);
    const { result } = renderHook(() => useCrossPromotionResumeJob());
    await expect(result.current("plan-1")).rejects.toThrow();

    await expect(result.current("plan-1")).resolves.toEqual(running.job);

    expect(resumeJob).toHaveBeenCalledTimes(2);
  });

  it("shows the reason of a refusal and asks anew after it", async () => {
    const resumeJob = vi
      .spyOn(crossPromotionPlansApi, "resumeJob")
      .mockRejectedValueOnce(
        failure(409, "The promotion is being changed right now"),
      )
      .mockResolvedValue(admitted("job-2"));
    const { result } = renderHook(() => useCrossPromotionResumeJob());

    await expect(result.current("plan-1")).rejects.toThrow(
      "The promotion is being changed right now",
    );
    await result.current("plan-1");

    const [refusedKey, nextKey] = keys(resumeJob);
    expect(nextKey).not.toBe(refusedKey);
    expect(track).toHaveBeenCalledExactlyOnceWith({ id: "job-2" });
  });
});

describe("useCrossPromotionRemovalJob", () => {
  it("hands the deletion to the shared job layer", async () => {
    track.mockReset();
    const removeJob = vi
      .spyOn(crossPromotionPlansApi, "removeJob")
      .mockResolvedValue(admitted("job-9"));
    const { result } = renderHook(() => useCrossPromotionRemovalJob());

    await expect(result.current("plan-1")).resolves.toEqual({ id: "job-9" });

    expect(removeJob).toHaveBeenCalledExactlyOnceWith("plan-1");
    expect(track).toHaveBeenCalledExactlyOnceWith({ id: "job-9" });
  });
});

describe("useCrossPromotionRescheduleJob", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    track.mockReset();
  });

  it("starts the reschedule job of a plan and hands it to the shared job layer", async () => {
    const rescheduleJob = vi
      .spyOn(crossPromotionPlansApi, "rescheduleJob")
      .mockResolvedValue(admitted("job-1"));
    const { result } = renderHook(() => useCrossPromotionRescheduleJob());

    await expect(result.current("plan-1", form("Spring"))).resolves.toEqual({
      id: "job-1",
    });

    expect(rescheduleJob).toHaveBeenCalledExactlyOnceWith(
      "plan-1",
      form("Spring"),
      expect.stringMatching(/^[A-Za-z0-9_-]{8,64}$/),
    );
    expect(track).toHaveBeenCalledExactlyOnceWith({ id: "job-1" });
  });

  it("starts the publish-now job of a plan and hands it to the shared job layer", async () => {
    const publishNowJob = vi
      .spyOn(crossPromotionPlansApi, "publishNowJob")
      .mockResolvedValue(admitted("job-2"));
    const { result } = renderHook(() => useCrossPromotionPublishNowJob());

    await expect(result.current("plan-1", form("Spring"))).resolves.toEqual({
      id: "job-2",
    });

    expect(publishNowJob).toHaveBeenCalledExactlyOnceWith(
      "plan-1",
      form("Spring"),
      expect.stringMatching(/^[A-Za-z0-9_-]{8,64}$/),
    );
    expect(track).toHaveBeenCalledExactlyOnceWith({ id: "job-2" });
  });

  it("starts the publish-now job of one partner post and hands it to the shared job layer", async () => {
    const start = vi
      .spyOn(crossPromotionPlansApi, "publishPublicationNowJob")
      .mockResolvedValue(admitted("job-3"));
    const { result } = renderHook(() => useCrossPromotionPublishPublicationNowJob());

    await result.current("plan-1", "pub-1", form("Spring"));

    expect(start).toHaveBeenCalledExactlyOnceWith(
      "plan-1",
      "pub-1",
      form("Spring"),
      expect.stringMatching(/^[A-Za-z0-9_-]{8,64}$/),
    );
    expect(track).toHaveBeenCalledExactlyOnceWith({ id: "job-3" });
  });

  it("repeats a lost answer under the same key and a changed form under another", async () => {
    const rescheduleJob = vi
      .spyOn(crossPromotionPlansApi, "rescheduleJob")
      .mockRejectedValueOnce(failure())
      .mockResolvedValue(admitted("job-1"));
    const { result } = renderHook(() => useCrossPromotionRescheduleJob());

    await expect(result.current("plan-1", form("Spring"))).rejects.toThrow();
    await result.current("plan-1", form("Spring"));
    await result.current("plan-1", form("Summer"));

    const calls = rescheduleJob.mock.calls.map(([, , key]) => key);
    expect(calls[1]).toBe(calls[0]);
    expect(calls[2]).not.toBe(calls[0]);
  });
});

it("does not register an original workspace job in a newly selected workspace", async () => {
  track.mockReset();
  localStorage.setItem("selected-workspace-id", "workspace-a");
  let finish!: (value: ReturnType<typeof admitted>) => void;
  const schedule = vi.spyOn(crossPromotionPlansApi, "scheduleJob").mockReturnValue(new Promise((resolve) => { finish = resolve; }));
  const { result } = renderHook(() => useCrossPromotionScheduleJob());
  const pending = result.current(form("Spring"), "workspace-a");
  localStorage.setItem("selected-workspace-id", "workspace-b");
  finish(admitted("job-a"));
  await pending;
  expect(schedule).toHaveBeenCalledWith(form("Spring"), expect.any(String), "workspace-a");
  expect(track).not.toHaveBeenCalled();
  localStorage.removeItem("selected-workspace-id");
});
