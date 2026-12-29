import { expect, it } from "vitest";
import { wirePromotionTargets } from "./cross-promotion-wire-targets";

it("keeps the previous request body when channels are unique", () => {
  const targets = [
    { telegramChannelId: "a", clientId: "local-a", promoId: "p", inviteLinkId: "l" },
    { telegramChannelId: "b", clientId: "local-b", promoId: "q", inviteLinkId: "m" },
  ];
  expect(wirePromotionTargets(targets, [])).toEqual([
    { telegramChannelId: "a", promoId: "p", inviteLinkId: "l" },
    { telegramChannelId: "b", promoId: "q", inviteLinkId: "m" },
  ]);
});

it("retains identities for repeated channels and ids already returned by the API", () => {
  const targets = [
    { telegramChannelId: "a", clientId: "one", inviteLinkId: "l" },
    { telegramChannelId: "a", clientId: "two", inviteLinkId: "m" },
    { telegramChannelId: "b", clientId: "saved", inviteLinkId: "n" },
    { telegramChannelId: "c", clientId: "new", inviteLinkId: "o" },
  ];
  expect(wirePromotionTargets(targets, [targets[2]])).toEqual([
    targets[0], targets[1], targets[2], { telegramChannelId: "c", inviteLinkId: "o" },
  ]);
});
