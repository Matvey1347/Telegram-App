import { beforeEach, describe, expect, it, vi } from "vitest";
import { redirectKeepingDesign } from "./redirect-keeping-design";

const mocks = vi.hoisted(() => ({ headers: new Headers() }));
vi.mock("next/headers", () => ({ headers: async () => mocks.headers }));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(path);
  },
}));

const expectRedirect = (path: string, target: string) => expect(redirectKeepingDesign(path)).rejects.toThrow(new Error(target));
const visitNew = (search: string) => {
  mocks.headers = new Headers({ "x-nexeloq-new-design": "1", "x-nexeloq-new-design-search": search });
};

describe("redirectKeepingDesign", () => {
  beforeEach(() => {
    mocks.headers = new Headers();
  });

  it("keeps the query of a /new address", async () => {
    visitNew("?workspaceId=w1&tag=a&tag=b&_rsc=1x2");
    await expectRedirect("/ai/usage", "/new/ai/usage?workspaceId=w1&tag=a&tag=b");
    await expectRedirect("/finance#accounts", "/new/finance?workspaceId=w1&tag=a&tag=b#accounts");
  });

  it("lets the target keep the parameters it sets itself", async () => {
    visitNew("?section=promo&workspaceId=w1");
    await expectRedirect("/ad-campaigns?section=mutual-promotion", "/new/ad-campaigns?section=mutual-promotion&workspaceId=w1");
  });

  it("redirects without a query, and from plain addresses, as before", async () => {
    visitNew("");
    await expectRedirect("/ai/usage", "/new/ai/usage");
    mocks.headers = new Headers();
    await expectRedirect("/finance#accounts", "/finance#accounts");
  });
});
