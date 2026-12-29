import { expect, it, vi } from "vitest";
import { reportBoundaryError } from "./error-recovery";

const log = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@/lib/api", () => ({ applicationLogsApi: { createClientLog: log } }));

it("reports a redacted error and build version through the existing log endpoint", async () => {
  await reportBoundaryError(new Error("Loading chunk https://example.test/a?token=abc failed; token=secret"));
  expect(log).toHaveBeenCalledWith({ message: "Error: Loading chunk [url] failed; token=[redacted]", metadata: { source: "error-boundary", buildVersion: expect.any(String) } });
});
