// @vitest-environment jsdom
import { beforeEach, expect, it, onTestFinished, vi } from "vitest";
import type { InternalAxiosRequestConfig } from "axios";

beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
  window.history.replaceState(null, "", "/settings");
});

it("opens the login page once, however many requests answered 401", async () => {
  const { leaveForLogin, sessionHint } = await import("./auth");
  leaveForLogin("/settings#first");
  leaveForLogin("/settings#second");
  expect(window.location.hash).toBe("#first");
  expect(sessionHint()).toBe("signed-out");
});

it("loads the login page once more when the first load was cancelled", async () => {
  vi.useFakeTimers();
  onTestFinished(() => { vi.useRealTimers(); });
  const { leaveForLogin, LOGIN_LOAD_RETRY_MS } = await import("./auth");
  leaveForLogin("/settings#login");
  window.history.replaceState(null, "", "/settings");
  vi.advanceTimersByTime(LOGIN_LOAD_RETRY_MS);
  expect(window.location.hash).toBe("#login");
});

it("tells the listeners of a 401 that the page is already leaving", async () => {
  const { api } = await import("@/lib/http/api-client");
  const { isLeavingForLogin, SESSION_HINT, AUTH_RETURN_TO_KEY } = await import("./auth");
  api.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
    const response = { data: {}, status: 401, statusText: "Unauthorized", headers: {}, config };
    throw Object.assign(new Error("unauthorized"), { isAxiosError: true, config, response });
  };
  const seen: boolean[] = [];
  const listen = () => seen.push(isLeavingForLogin());
  window.addEventListener(SESSION_HINT, listen);
  await expect(api.get("/auth/me")).rejects.toBeTruthy();
  window.removeEventListener(SESSION_HINT, listen);
  expect(seen).toEqual([true]);
  expect(localStorage.getItem(AUTH_RETURN_TO_KEY)).toBe("/settings");
});
