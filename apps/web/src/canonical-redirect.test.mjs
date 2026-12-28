import test from "node:test";
import assert from "node:assert/strict";
import nextConfig from "../next.config.ts";

test("the apex domain redirects to the same path on www", async () => {
  const redirects = await nextConfig.redirects();
  assert.deepEqual(redirects.find((rule) => rule.has?.some((condition) => condition.type === "host")), {
    source: "/:path*",
    has: [{ type: "host", value: "nexeloq\\.com" }],
    destination: "https://www.nexeloq.com/:path*",
    permanent: true,
  });
});
