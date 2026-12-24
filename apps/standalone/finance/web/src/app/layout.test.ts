import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("@consumer-finance/web/provider/consumer-finance-provider", () => ({}));
vi.mock("@consumer-finance/web/components/telegram/telegram-web-app-sdk", () => ({}));
vi.mock("@finance-web/components/finance-database-environment-badge", () => ({}));
vi.mock("@finance-web/components/finance-root-app", () => ({}));
vi.mock("@finance-web/components/finance-marketing-home", () => ({}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));

import { metadata as layout } from "./layout";
import { generateMetadata as home } from "./page";
import { generateMetadata as login } from "./login/page";
import { metadata as app } from "./app/page";
import { generateMetadata as bot } from "./finance/[botId]/page";

describe("Groshly installation metadata", () => {
  it("keeps the manifest and opaque Apple icon across page overrides", async () => {
    expect(layout.manifest).toBe("/manifest.webmanifest");
    const botMetadata = await bot({ params: Promise.resolve({ botId: "test bot" }) });
    const pages = [layout, await home(), await login(), app, botMetadata];
    for (const page of pages) {
      expect(page.icons).toMatchObject({ apple: [{ url: expect.stringMatching(/groshly(-dev)?-apple-touch\.png$/), sizes: "180x180", type: "image/png" }] });
    }
    expect(botMetadata.manifest).toBe("/finance/test%20bot/manifest.webmanifest");
  });

  it("selects the correct Apple icon for each environment", async () => {
    for (const development of [false, true]) {
      vi.resetModules();
      vi.doMock("@finance-web/config/public-env", () => ({ publicFinanceWebEnvironment: { isDevelopment: development } }));
      const { financeMetadataIcons } = await import("@finance-web/lib/finance-brand-icon");
      const icon = financeMetadataIcons("dark").apple[0];
      expect(icon.url).toBe(development ? "/brand/groshly-dev-apple-touch.png" : "/brand/groshly-apple-touch.png");
      expect(readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../../public", `.${icon.url}`)).length).toBeGreaterThan(0);
    }
    vi.doUnmock("@finance-web/config/public-env");
  });

  it.each(["groshly-apple-touch.png", "groshly-dev-apple-touch.png"])("ships %s as opaque 180px PNG", (name) => {
    const png = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../../public/brand", name));
    expect(png.readUInt32BE(16)).toBe(180);
    expect(png.readUInt32BE(20)).toBe(180);
    expect(png[25]).toBe(2);
  });
});
