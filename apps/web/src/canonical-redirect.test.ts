import { expect, it } from "vitest";
import nextConfig from "../next.config";

it("the apex domain redirects to the same path on www", async () => {
  const redirects = (await nextConfig.redirects?.()) ?? [];
  expect(redirects.find((rule) => rule.has?.some((condition) => condition.type === "host"))).toEqual({
    source: "/:path*",
    has: [{ type: "host", value: "nexeloq\\.com" }],
    destination: "https://www.nexeloq.com/:path*",
    permanent: true,
  });
});
