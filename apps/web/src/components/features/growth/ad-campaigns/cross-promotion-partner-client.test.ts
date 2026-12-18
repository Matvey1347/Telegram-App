import { describe, expect, it, vi } from "vitest";
import type { TelegramAdvertiser } from "@telegram-system/shared";
import { ensureCrossPromotionPartnerClient, existingPartnerClientByTelegramIdentity } from "./cross-promotion-partner-client";

const advertiser = (id: string, telegramUsername: string | null) =>
  ({ id, telegramUsername } as TelegramAdvertiser);

describe("existingPartnerClientByTelegramIdentity", () => {
  it("reuses a client by Telegram handle regardless of @ prefix or casing", () => {
    expect(
      existingPartnerClientByTelegramIdentity(
        [advertiser("existing-a20", "A20_admin")],
        "@a20_ADMIN",
      )?.id,
    ).toBe("existing-a20");
  });

  it("does not turn a VP-only partner into a new CRM client", () => {
    expect(
      existingPartnerClientByTelegramIdentity(
        [advertiser("another", "another_partner")],
        "@puteshestvuiii",
      ),
    ).toBeNull();
  });
});

const search = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api", () => ({ telegramAdSalesApi: { searchAdvertisers: search } }));

it("uses the submit workspace when resolving a VP partner after a workspace switch", async () => {
  localStorage.setItem("selected-workspace-id", "workspace-b");
  search.mockResolvedValue([{ id: "partner-a", telegramUsername: "partner" }]);
  await expect(ensureCrossPromotionPartnerClient({
    advertiserId: null, contact: "@partner", telegramUsername: "@partner", workspaceId: "workspace-a",
  })).resolves.toBe("partner-a");
  expect(search).toHaveBeenCalledWith({ q: "@partner", limit: 20 }, "workspace-a");
  localStorage.removeItem("selected-workspace-id");
});
