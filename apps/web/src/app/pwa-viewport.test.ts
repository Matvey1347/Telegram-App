import { expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/components/telegram/telegram-web-app-sdk", () => ({}));
vi.mock("@/components/layout/database-environment-badge", () => ({}));

import { metadata, viewport } from "./layout";

it("keeps the installed iOS status bar outside the page viewport", () => {
  expect(metadata.appleWebApp).toMatchObject({ capable: true, statusBarStyle: "default" });
  expect(viewport.viewportFit).toBe("cover");
});
