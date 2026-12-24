import type { InternalAxiosRequestConfig } from "axios";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "@/lib/http/api-client";
import { aiConnectionsApi, aiSubscriptionApi } from "./ai-api";

vi.mock("@/lib/http/production-confirmation", () => ({ productionActionHeaders: async () => undefined }));
const original = api.defaults.adapter;
afterEach(() => { api.defaults.adapter = original; localStorage.removeItem("selected-workspace-id"); });

it("asks for connections and sign-in codes of the screen's workspace, not of the selected one", async () => {
  const sent: unknown[] = [];
  api.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
    sent.push(config.headers.get("X-Workspace-Id"));
    return { data: {}, status: 200, statusText: "OK", headers: {}, config };
  };
  localStorage.setItem("selected-workspace-id", "selected");
  await aiSubscriptionApi.loginStatus("screen");
  await aiSubscriptionApi.startLogin("screen");
  await aiSubscriptionApi.cancelLogin("screen");
  await aiSubscriptionApi.update("screen", { enabled: true });
  await aiSubscriptionApi.remove("screen");
  await aiConnectionsApi.list("screen");
  await aiConnectionsApi.saveKey("screen", "OPENAI_API", "sk-x");
  await aiConnectionsApi.setEnabled("screen", "OPENAI_API", false);
  await aiConnectionsApi.remove("screen", "OPENAI_API");
  expect(sent).toEqual(Array(9).fill("screen"));
});
