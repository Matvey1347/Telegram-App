import type { AxiosInstance } from "axios";
import { expect, it, vi } from "vitest";
import { createTrashApi } from "./trash-api";

it("keeps restore feedback under the page's control", async () => {
  const patch = vi.fn().mockResolvedValue({ data: { count: 0 } });
  const api = createTrashApi({ patch } as unknown as AxiosInstance);
  await expect(api.restore("finance_bot_account", "id")).resolves.toEqual({ count: 0 });
  expect(patch).toHaveBeenCalledWith("/trash/finance_bot_account/id/restore", undefined, expect.objectContaining({ feedback: { mode: "managed" } }));
});
