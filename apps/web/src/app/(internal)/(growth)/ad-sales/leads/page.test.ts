import { describe, expect, it, vi } from "vitest";

const redirect = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ redirect }));

import Page from "./page";

describe("legacy advertiser search route", () => {
  it("redirects to the search view in clients", async () => {
    await Page();
    expect(redirect).toHaveBeenCalledWith("/ad-sales?view=leads");
  });
});
