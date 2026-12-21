import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useAuth } from "./use-auth";

vi.mock("@/lib/api", () => ({
  authApi: { me: async () => ({ user: { id: "alice" } }) },
}));

it("restores a cookie session on a protected page without a stored token", async () => {
  localStorage.clear();
  const client = new QueryClient();
  const { result } = renderHook(useAuth, {
    wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
  expect(result.current.isAuthenticated).toBe(false);
  await waitFor(() => expect(result.current.isAuthenticated).toBe(true));
  expect(result.current.user?.id).toBe("alice");
  expect(localStorage.getItem("telegram_system_access_token")).toBeNull();
});
