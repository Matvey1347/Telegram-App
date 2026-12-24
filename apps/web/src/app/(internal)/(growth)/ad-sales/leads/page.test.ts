import { describe, expect, it, vi } from "vitest";

const redirect = vi.hoisted(() => vi.fn());
const requestHeaders = vi.hoisted(() => new Headers());
vi.mock("next/navigation", () => ({ redirect }));
vi.mock("next/headers", () => ({ headers: async () => requestHeaders }));

import Page from "./page";

describe("legacy advertiser search route", () => {
  it("redirects to the search view in clients", async () => {
    await Page();
    expect(redirect).toHaveBeenCalledWith("/ad-sales?view=leads");
  });

  it("stays in the new design when the address asked for it", async () => {
    requestHeaders.set("x-nexeloq-new-design", "1");
    await Page();
    expect(redirect).toHaveBeenLastCalledWith("/new/ad-sales?view=leads");
  });
});
