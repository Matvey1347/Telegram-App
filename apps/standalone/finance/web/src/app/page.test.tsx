import { beforeEach, describe, expect, it, vi } from "vitest";

const cookieStore = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => (cookieStore.has(name) ? { value: cookieStore.get(name) } : undefined) }),
}));
const redirect = vi.fn((path: string) => { throw new Error(`NEXT_REDIRECT:${path}`); });
vi.mock("next/navigation", () => ({ redirect: (path: string) => redirect(path) }));

import FinanceHomePage from "./page";
import { SESSION_HINT_COOKIE } from "@finance-web/lib/session-hint";

describe("finance home page", () => {
  beforeEach(() => { cookieStore.clear(); redirect.mockClear(); });

  it("never renders the landing for a signed-in browser (first frame)", async () => {
    cookieStore.set(SESSION_HINT_COOKIE, "1");
    await expect(FinanceHomePage()).rejects.toThrow("NEXT_REDIRECT:/app");
  });

  it("renders the landing for a signed-out visitor", async () => {
    const element = await FinanceHomePage();
    expect(redirect).not.toHaveBeenCalled();
    expect(element).toBeTruthy();
  });

  it("renders the landing when the session check failed and the hint was cleared", async () => {
    cookieStore.set(SESSION_HINT_COOKIE, "");
    const element = await FinanceHomePage();
    expect(redirect).not.toHaveBeenCalled();
    expect(element).toBeTruthy();
  });
});
