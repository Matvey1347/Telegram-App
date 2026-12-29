import { afterEach, expect, it, vi } from "vitest";
import { reportBoundaryError } from "./error-recovery";

afterEach(() => vi.unstubAllGlobals());

it("reports a safe diagnostic and build version through the existing log endpoint, even during navigation", async () => {
  const fetchLog = vi.fn<typeof fetch>(async () => new Response(null, { status: 201 }));
  vi.stubGlobal("fetch", fetchLog);
  await reportBoundaryError(new Error("Loading chunk https://example.test/a?token=abc failed; token=secret"));
  expect(fetchLog).toHaveBeenCalledWith(expect.stringMatching(/\/application-logs\/client$/), expect.objectContaining({ method: "POST", credentials: "include", keepalive: true }));
  expect(JSON.parse(String(fetchLog.mock.calls[0][1]?.body))).toEqual({ message: "Error: Loading chunk failed", metadata: { source: "error-boundary", buildVersion: expect.any(String) } });
});
