import { render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { rememberedTabCookieName } from "@/lib/remembered-tab-cookie";

const replace = vi.fn();
let currentPath = "/";
vi.mock("next/navigation", () => ({
  usePathname: () => currentPath,
  useRouter: () => ({ replace }),
}));

const cookieName = rememberedTabCookieName("lastpage", "ws1");
const readCookie = () => document.cookie.split("; ").find((c) => c.startsWith(`${cookieName}=`));

async function mount(workspaceId = "ws1") {
  const { useLastPageMemory } = await import("./use-last-page-memory");
  function Fixture() {
    useLastPageMemory(workspaceId);
    return null;
  }
  return render(<Fixture />);
}

describe("useLastPageMemory", () => {
  beforeEach(() => {
    vi.resetModules();
    replace.mockClear();
    sessionStorage.clear();
    document.cookie = `${cookieName}=; Path=/; Max-Age=0`;
    window.history.replaceState(null, "", "/");
  });

  it("saves the opened internal page and skips service pages", async () => {
    currentPath = "/ad-sales/deals";
    await mount();
    expect(decodeURIComponent(readCookie() ?? "")).toBe(`${cookieName}=/ad-sales/deals`);
    document.cookie = `${cookieName}=; Path=/; Max-Age=0`;
    vi.resetModules();
    currentPath = "/login";
    await mount();
    expect(readCookie()).toBeUndefined();
  });

  it("opens the saved page on a fresh launch of '/'", async () => {
    document.cookie = `${cookieName}=${encodeURIComponent("/trash")}; Path=/`;
    currentPath = "/";
    await mount();
    expect(replace).toHaveBeenCalledWith("/trash");
  });

  it("does not redirect a deep link or another workspace, and never loops", async () => {
    document.cookie = `${cookieName}=${encodeURIComponent("/trash")}; Path=/`;
    window.history.replaceState(null, "", "/?startapp=x");
    currentPath = "/";
    await mount();
    expect(replace).not.toHaveBeenCalled();

    vi.resetModules();
    sessionStorage.clear();
    window.history.replaceState(null, "", "/");
    await mount("ws2");
    expect(replace).not.toHaveBeenCalled();

    vi.resetModules();
    sessionStorage.clear();
    await mount();
    expect(replace).toHaveBeenCalledTimes(1);
    // Same launch, user opens "/" again from the sidebar: no second redirect.
    vi.resetModules();
    await mount();
    expect(replace).toHaveBeenCalledTimes(1);
  });
});
