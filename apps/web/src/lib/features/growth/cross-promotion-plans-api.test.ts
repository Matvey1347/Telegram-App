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

  it("hands the edit of partner posts to one job route, without a stream", async () => {
    const admission = { job: { id: "job-1" }, replayed: false };
    const payload = { title: "Partner post" };
    post.mockResolvedValue({ data: admission });
    const { crossPromotionPlansApi } =
      await import("./cross-promotion-plans-api");

    await expect(
      crossPromotionPlansApi.updatePublicationsJob(
        "plan-1",
        ["publication-1", "publication-2"],
        payload as never,
        "key-of-submit",
      ),
    ).resolves.toBe(admission);

    expect(post).toHaveBeenCalledExactlyOnceWith(
      "/cross-promotion-plans/plan-1/publication-update-jobs?publicationId=publication-1&publicationId=publication-2",
      payload,
      expect.objectContaining({
        headers: { "Idempotency-Key": "key-of-submit" },
        feedback: { mode: "silent" },
      }),
    );
    expect(streamProgressAction).not.toHaveBeenCalled();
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
});

it("pins a VP scheduling admission to the workspace captured at submit", async () => {
  post.mockResolvedValue({ data: { job: { id: "job-1" } } });
  const { crossPromotionPlansApi } = await import("./cross-promotion-plans-api");
  await crossPromotionPlansApi.scheduleJob({ title: "VP" } as never, "submit-key", "workspace-a");
  expect(post).toHaveBeenLastCalledWith(
    "/cross-promotion-plans/schedule-jobs", expect.anything(),
    expect.objectContaining({ headers: { "Idempotency-Key": "submit-key", "X-Workspace-Id": "workspace-a" } }),
  );
});

it("dismisses the selected debt and names the result without saying a post was created", async () => {
  const updated = { id: "plan-1", pendingPlacements: [] };
  post.mockResolvedValue({ data: updated });
  const { crossPromotionPlansApi } = await import("./cross-promotion-plans-api");
  await expect(crossPromotionPlansApi.dismissPending("plan-1", "pending-1", "Publication removed")).resolves.toBe(updated);
  expect(post).toHaveBeenLastCalledWith("/cross-promotion-plans/plan-1/pending-placements/pending-1/dismiss", undefined, expect.objectContaining({ feedback: { successMessage: "Publication removed" } }));
});

it("sends one complete publication for the selected debt to its workspace", async () => {
  const updated = { id: "plan-1", pendingPlacements: [] };
  const payload = { post: { text: "Ready" }, placements: [{ telegramChannelId: "a" }, { telegramChannelId: "b" }] };
  post.mockResolvedValue({ data: updated });
  const { crossPromotionPlansApi } = await import("./cross-promotion-plans-api");
  await expect(crossPromotionPlansApi.completePending("plan-1", "debt-1", payload as never, "workspace-1")).resolves.toBe(updated);
  expect(post).toHaveBeenLastCalledWith("/cross-promotion-plans/plan-1/pending-placements/debt-1/publication", payload,
    expect.objectContaining({ headers: { "X-Workspace-Id": "workspace-1" }, feedback: { mode: "managed" } }));
});
