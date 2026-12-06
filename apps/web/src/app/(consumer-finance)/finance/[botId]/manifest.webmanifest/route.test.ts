import { describe, expect, it } from "vitest";
import { GET } from "./route";

describe("Finance PWA manifest", () => {
  it("keeps Finance separately installable and scoped to its bot", async () => {
    const response = await GET(new Request("https://example.test/manifest.webmanifest"), {
      params: Promise.resolve({ botId: "bot/with spaces" }),
    });
    expect(response.headers.get("Content-Type")).toBe("application/manifest+json");
    const value = await response.json();
    expect(value.id).toBe("/finance/bot%2Fwith%20spaces?app=finance");
    expect(value.start_url).toBe(
      "/finance/bot%2Fwith%20spaces?source=pwa",
    );
    expect(value.scope).toBe("/finance/bot%2Fwith%20spaces");
    expect(value.display).toBe("standalone");
    expect(value.icons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ src: "/brand/groshly-icon.png", sizes: "512x512" }),
      ]),
    );
  });
});
