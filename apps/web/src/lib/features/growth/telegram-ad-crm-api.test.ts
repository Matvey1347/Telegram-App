import type { AxiosInstance } from "axios";
import { expect, it, vi } from "vitest";
import { createTelegramAdCrmApi } from "./telegram-ad-crm-api";

it("adds a client's channel without a notification: the form itself asks for the name", async () => {
  const post = vi.fn().mockResolvedValue({ data: {} });
  const silent = { feedback: { mode: "silent" } } as never;
  await createTelegramAdCrmApi({ post } as unknown as AxiosInstance, vi.fn(), silent).createAdvertiserChannel("a/b", { url: "t.me/+x" });
  expect(post).toHaveBeenCalledWith("/telegram-ad-sales/advertisers/a%2Fb/channels", { url: "t.me/+x" }, silent);
});
