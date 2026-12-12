import { renderHook } from "@testing-library/react";
import type {
  CreateCrossPromotionPlanPayload,
  WorkspaceJob,
} from "@telegram-system/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { crossPromotionPlansApi } from "@/lib/features/growth/cross-promotion-plans-api";
import { useCrossPromotionScheduleJob } from "./use-cross-promotion-schedule-job";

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
