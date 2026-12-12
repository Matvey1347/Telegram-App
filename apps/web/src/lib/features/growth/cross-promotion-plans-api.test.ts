import { beforeEach, describe, expect, it, vi } from "vitest";

const streamProgressAction = vi.fn();

const post = vi.fn();

vi.mock("@/lib/api", () => ({
  api: { post },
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
    const { feedback } = post.mock.calls[0][2] as {
      feedback: { successMessage: string };
    };
    expect(feedback.successMessage).toMatch(/accepted/i);
    expect(streamProgressAction).not.toHaveBeenCalled();
  });
});
