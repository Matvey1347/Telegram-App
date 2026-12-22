import { afterEach, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import { aiApi } from "./ai-api";

afterEach(() => vi.restoreAllMocks());

it("saves the limit to the workspace on screen even if another tab switched the stored one", async () => {
  localStorage.setItem("selected-workspace-id", "two");
  const get = vi.spyOn(api, "get").mockResolvedValue({ data: {} });
  const patch = vi.spyOn(api, "patch").mockResolvedValue({ data: {} });
  await aiApi.configuration("one");
  await aiApi.updateWorkspace("one", { monthlyBudget: "10" });
  expect(get.mock.calls[0][1]?.headers).toEqual({ "X-Workspace-Id": "one" });
  expect(patch.mock.calls[0][2]?.headers).toEqual({ "X-Workspace-Id": "one" });
});
