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
      .mockRejectedValueOnce(new Error("Network Error"))
      .mockResolvedValue(admitted("job-1"));
    const { result, rerender } = renderHook(() =>
      useCrossPromotionScheduleJob(),
    );

    await expect(result.current(form("Spring"))).rejects.toThrow(
      "Network Error",
    );
    expect(track).not.toHaveBeenCalled();
    rerender();
    await result.current(form("Spring"));

    const [first, second] = keys(scheduleJob);
    expect(second).toBe(first);
    expect(track).toHaveBeenCalledExactlyOnceWith({ id: "job-1" });
  });

  it("sends a changed form as another request: the server refuses a key reused for another body", async () => {
    const scheduleJob = vi
      .spyOn(crossPromotionPlansApi, "scheduleJob")
      .mockRejectedValueOnce(new Error("Schedule date must be in the future"))
      .mockResolvedValue(admitted("job-2"));
    const { result } = renderHook(() => useCrossPromotionScheduleJob());

    await expect(result.current(form("Spring"))).rejects.toThrow();
    await result.current(form("Summer"));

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
