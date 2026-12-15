import { beforeEach, describe, expect, it, vi } from "vitest";

const streamProgressAction = vi.fn();

const post = vi.fn();
const patch = vi.fn();

vi.mock("@/lib/api", () => ({
  api: { post, patch },
  streamProgressAction,
}));

describe("crossPromotionPlansApi publication updates", () => {
  beforeEach(() => {
    vi.resetModules();
    streamProgressAction.mockReset();
  });

  it("streams a PATCH update for one partner post", async () => {
    const result = { id: "plan-1" };
    const payload = { title: "Partner post" };
    const onProgress = vi.fn();
    streamProgressAction.mockResolvedValue(result);
    const { crossPromotionPlansApi } =
      await import("./cross-promotion-plans-api");

    await expect(
      crossPromotionPlansApi.updatePublicationInTelegram(
        "plan-1",
        "publication-1",
        payload as never,
        onProgress,
      ),
    ).resolves.toBe(result);

    expect(streamProgressAction).toHaveBeenCalledWith(
      "/cross-promotion-plans/plan-1/publications/publication-1/telegram",
      payload,
      onProgress,
      { method: "PATCH" },
    );
  });
});

describe("crossPromotionPlansApi.scheduleJob", () => {
  beforeEach(() => {
    vi.resetModules();
    post.mockReset();
    streamProgressAction.mockReset();
  });

  it("hands a new plan to the job route under the key of this submit, without a stream", async () => {
    const admission = { job: { id: "job-1" }, replayed: false };
    const payload = { title: "Partner post" };
    post.mockResolvedValue({ data: admission });
    const { crossPromotionPlansApi } =
      await import("./cross-promotion-plans-api");

    await expect(
      crossPromotionPlansApi.scheduleJob(payload as never, "key-of-submit"),
    ).resolves.toBe(admission);

    expect(post).toHaveBeenCalledExactlyOnceWith(
      "/cross-promotion-plans/schedule-jobs",
      payload,
      expect.objectContaining({
        headers: { "Idempotency-Key": "key-of-submit" },
      }),
    );
    // An accepted job is not announced as a finished action.
    expect(post.mock.calls[0][2]).toMatchObject({
      feedback: { mode: "silent" },
    });
    expect(streamProgressAction).not.toHaveBeenCalled();
  });

  it("hands a saved draft to the job route under the key of this request, without a stream", async () => {
    const admission = { job: { id: "job-2" }, replayed: false };
    post.mockResolvedValue({ data: admission });
    const { crossPromotionPlansApi } =
      await import("./cross-promotion-plans-api");

    await expect(
      crossPromotionPlansApi.resumeJob("plan-1", "key-of-request"),
    ).resolves.toBe(admission);

    expect(post).toHaveBeenCalledExactlyOnceWith(
      "/cross-promotion-plans/plan-1/resume-jobs",
      undefined,
      expect.objectContaining({
        headers: { "Idempotency-Key": "key-of-request" },
      }),
    );
    expect(post.mock.calls[0][2]).toMatchObject({
      feedback: { mode: "silent" },
    });
    expect(streamProgressAction).not.toHaveBeenCalled();
  });

  it("patches the publication times endpoint with from and to", async () => {
    const body = { plan: { id: "plan-1" }, channels: [] };
    patch.mockResolvedValue({ data: body });
    const { crossPromotionPlansApi } =
      await import("./cross-promotion-plans-api");

    await expect(
      crossPromotionPlansApi.movePublicationTimes("plan-1", "pub-1", {
        from: "2026-12-14T10:00:00.000Z",
        to: "2026-12-14T11:00:00.000Z",
      }),
    ).resolves.toBe(body);
    expect(patch).toHaveBeenCalledWith(
      "/cross-promotion-plans/plan-1/publications/pub-1/times",
      { from: "2026-12-14T10:00:00.000Z", to: "2026-12-14T11:00:00.000Z" },
      expect.anything(),
    );
  });
});
