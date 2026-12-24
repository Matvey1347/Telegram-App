import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";

describe("nexeloq-web health", () => {
  it("answers without upstream dependencies and is uncached", async () => {
    const response = GET();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toMatchObject({
      status: "ok",
      service: "nexeloq-web",
    });
  });

  afterEach(() => vi.unstubAllEnvs());

  it("reports the deployed commit for production acceptance", async () => {
    vi.stubEnv("RAILWAY_GIT_COMMIT_SHA", "abc1234def");
    expect((await GET().json()).version).toBe("abc1234def");
  });
});
