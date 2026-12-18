import { expect, it, vi } from "vitest";
import { createTelegramAdSalesApi } from "./telegram-ad-sales-api";

it("pins a checkout stream to the submit workspace", async () => {
  const streamProgressAction = vi.fn().mockResolvedValue({});
  const api = createTelegramAdSalesApi({ api: {} as never, getPaginated: vi.fn() as never, silentFeedbackConfig: {}, streamProgressAction: streamProgressAction as never });
  await api.checkoutSaleWorkflow({} as never, () => undefined, "workspace-a");
  expect(streamProgressAction).toHaveBeenCalledWith("/telegram-ad-sales/checkout-workflow", {}, expect.any(Function), expect.objectContaining({ headers: { "X-Workspace-Id": "workspace-a" }, signal: expect.any(AbortSignal) }));
});
