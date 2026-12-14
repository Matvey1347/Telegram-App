import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";

describe("Finance PWA manifest", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("is installed from the standalone Finance root", async () => {
    const response = GET();
    expect(response.headers.get("Content-Type")).toBe("application/manifest+json");
    const value = await response.json();
    expect(value.id).toBe("/?app=finance");
    expect(value.start_url).toBe("/?source=pwa");
    expect(value.scope).toBe("/");
    expect(value.display).toBe("standalone");
    expect(value.name).toBe("Groshly");
    expect(value.icons?.[0]?.src).toBe("/brand/groshly-icon-v2-192.png");
  });

  it("uses the marked icon only for local development", async () => {
    vi.stubEnv("NODE_ENV", "development");
    expect((await GET().json()).icons[0].src).toBe("/brand/groshly-dev-icon-192.png");
    vi.stubEnv("NODE_ENV", "production");
    expect((await GET().json()).icons[0].src).toBe("/brand/groshly-icon-v2-192.png");
  });
});
