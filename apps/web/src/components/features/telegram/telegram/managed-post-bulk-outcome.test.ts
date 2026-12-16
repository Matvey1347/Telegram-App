import { describe, expect, it } from "vitest";
import { bulkFailureMessage } from "./managed-post-bulk-outcome";

const t = (key: string, values?: Record<string, unknown>) =>
  `${key}:${JSON.stringify(values ?? {})}`;
const result = (over: object) => ({
  total: 3,
  successCount: 2,
  failedCount: 1,
  skippedCount: 0,
  results: [],
  ...over,
});

describe("bulkFailureMessage", () => {
  it("is null when no post failed, so the modal may close", () => {
    expect(
      bulkFailureMessage(result({ failedCount: 0 }) as never, "en", t as never),
    ).toBeNull();
  });

  it("summarises a group action with failed posts so the modal stays open", () => {
    expect(bulkFailureMessage(result({}) as never, "en", t as never)).toBe(
      'telegram.posts.bulk.completed:{"success":2,"failed":1,"skipped":0}',
    );
  });

  it("reports the post error for a single-post action", () => {
    const single = result({
      total: 1,
      successCount: 0,
      results: [
        {
          action: "FAILED",
          success: false,
          skipped: false,
          error: "Read-only",
        },
      ],
    });
    expect(bulkFailureMessage(single as never, "en", t as never)).toBe(
      "Read-only",
    );
  });
});
