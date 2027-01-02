import type { InternalAxiosRequestConfig } from "axios";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { authApi } from "@/lib/api";
import { api } from "@/lib/http/api-client";

vi.mock("@/lib/http/production-confirmation", () => ({ productionActionHeaders: async () => undefined }));

const originalAdapter = api.defaults.adapter;
let sent: unknown[] = [];

beforeEach(() => {
  sent = [];
  api.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
    sent.push(config.headers.get("X-Embedded-Session") ?? null);
    return { data: {}, status: 201, statusText: "Created", headers: {}, config };
  };
});
afterEach(() => {
  api.defaults.adapter = originalAdapter;
  vi.restoreAllMocks();
  localStorage.clear();
});

const signInAndRegister = async () => {
  await authApi.login("a@example.test", "password");
  await authApi.register({ email: "a@example.test", password: "password", name: "A" });
};

it("asks for an embedded session inside another site's window", async () => {
  vi.spyOn(window, "parent", "get").mockReturnValue({} as Window);
  await signInAndRegister();
  expect(sent).toEqual(["1", "1"]);
});

it("keeps the usual session in a normal tab and in the Telegram apps", async () => {
  await signInAndRegister();
  expect(sent).toEqual([null, null]);
});
