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

async function mount(workspaceId: string | null = "ws1", canOpen?: (p: string) => boolean) {
  const { useLastPageMemory } = await import("./use-last-page-memory");
  function Fixture() {
    useLastPageMemory(workspaceId, canOpen);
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
    document.cookie = `${rememberedTabCookieName("lastpage", "ws2")}=; Path=/; Max-Age=0`;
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
    document.cookie = `${cookieName}=${encodeURIComponent("/trash")}; Path=/`;
    const view = await mount();
    expect(replace).toHaveBeenCalledTimes(1);
    // Same page load, user opens "/" from the sidebar: no second redirect (module guard kept).
    view.rerender(<></>);
    currentPath = "/trash";
    await mount();
    currentPath = "/";
    await mount();
    expect(replace).toHaveBeenCalledTimes(1);
    // A new launch of the app in the same tab/session (fresh page load) restores again.
    vi.resetModules();
    replace.mockClear();
    document.cookie = `${cookieName}=${encodeURIComponent("/trash")}; Path=/`;
    await mount();
    expect(replace).toHaveBeenCalledWith("/trash");
  });

  it("remembers the dashboard as the last page", async () => {
    currentPath = "/";
    await mount();
    expect(decodeURIComponent(readCookie() ?? "")).toBe(`${cookieName}=/`);
  });

  it("does not stamp the old path onto a newly selected workspace", async () => {
    const { useLastPageMemory } = await import("./use-last-page-memory");
    function Fixture({ ws }: { ws: string }) {
      useLastPageMemory(ws);
      return null;
    }
    currentPath = "/trash";
    const view = render(<Fixture ws="ws1" />);
    view.rerender(<Fixture ws="ws2" />);
    expect(document.cookie).not.toContain(rememberedTabCookieName("lastpage", "ws2"));
    document.cookie = `${rememberedTabCookieName("lastpage", "ws2")}=; Path=/; Max-Age=0`;
  });

  it("waits for a verified workspace and never saves '/' before the launch decision", async () => {
    document.cookie = `${cookieName}=${encodeURIComponent("/trash")}; Path=/`;
    currentPath = "/";
    await mount(null);
    expect(replace).not.toHaveBeenCalled();
    expect(decodeURIComponent(readCookie() ?? "")).toBe(`${cookieName}=/trash`);
  });

  it("falls back to the default page when the saved route is not allowed", async () => {
    document.cookie = `${cookieName}=${encodeURIComponent("/trash")}; Path=/`;
    currentPath = "/";
    await mount("ws1", () => false);
    expect(replace).not.toHaveBeenCalled();
  });

  it("stores the static parent for a detail page (/telegram/channels/[id]) and reveals the page", async () => {
    document.documentElement.setAttribute("data-nexeloq-launch-pending", "");
    currentPath = "/telegram/channels/abc";
    await mount();
    expect(decodeURIComponent(readCookie() ?? "")).toBe(`${cookieName}=/telegram-channels`);
    expect(document.documentElement.hasAttribute("data-nexeloq-launch-pending")).toBe(false);
  });
});
