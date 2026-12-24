import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useTelegramPostSelection } from "./use-telegram-post-selection";

type Input = Parameters<typeof useTelegramPostSelection>[0];

function startPost(newPostAt: string | null) {
  const set = { setMode: vi.fn(), setScheduleDate: vi.fn(), setScheduleTime: vi.fn() };
  const input = new Proxy({
    ...set, newPostToken: newPostAt ? 0 : 1, newPostAt, workspaceTimezone: "Europe/Kyiv", assignedMemberId: "me",
    iconRef: {}, iconAutofillRef: {}, creatingPostIdRef: {}, restoredPostIdRef: {}, editing: null, authoritativeEditingPost: null,
  } as Record<string, unknown>, { get: (target, key: string) => (key.startsWith("set") ? target[key] ??= vi.fn() : target[key]) });
  renderHook(() => useTelegramPostSelection(input as unknown as Input), {
    wrapper: ({ children }) => <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>,
  });
  return set;
}

it("schedules a new post for the chosen place in the workspace timezone", () => {
  const set = startPost("2026-12-22T22:30:00.000Z");
  expect(set.setMode).toHaveBeenLastCalledWith("schedule");
  expect(set.setScheduleDate).toHaveBeenLastCalledWith("2026-12-23");
  expect(set.setScheduleTime).toHaveBeenLastCalledWith("00:30");
});

it("ignores a broken time in the address", () => {
  expect(startPost("soon").setMode).not.toHaveBeenCalled();
});

it("starts a plain draft without a chosen place", () => {
  expect(startPost(null).setMode).toHaveBeenLastCalledWith("draft");
});
