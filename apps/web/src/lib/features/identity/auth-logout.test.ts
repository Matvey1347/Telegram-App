// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AUTH_TOKEN_KEY, logout } from "./auth";

describe("logout", () => {
  beforeEach(() => {
    localStorage.setItem(AUTH_TOKEN_KEY, "tok-1");
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it("revokes the session on the server by cookie and removes the legacy credential", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", fetchMock);
    await logout({ redirect: false });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toMatch(/\/auth\/logout$/);
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("include");
    expect(new Headers(init.headers).has("Authorization")).toBe(false);
    expect(localStorage.getItem(AUTH_TOKEN_KEY)).toBeNull();
  });

  it("still logs out locally when the revoke request fails", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network")));
    await expect(logout({ redirect: false })).resolves.toBeUndefined();
    expect(localStorage.getItem(AUTH_TOKEN_KEY)).toBeNull();
  });

  it("removes a cache written while server logout is still in flight", async () => {
    let finish!: () => void;
    vi.stubGlobal("fetch", vi.fn().mockImplementation(() => new Promise((resolve) => { finish = () => resolve({ ok: true }); })));
    localStorage.setItem("telegram-system-react-query-cache", "saved");
    const signingOut = logout({ redirect: false });
    expect(localStorage.getItem("telegram-system-react-query-cache")).toBeNull();
    localStorage.setItem("telegram-system-react-query-cache", "late cache");
    finish();
    await signingOut;
    expect(localStorage.getItem("telegram-system-react-query-cache")).toBeNull();
  });

  it("revokes even without any local storage", async () => {
    localStorage.clear();
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await logout({ redirect: false });
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});
