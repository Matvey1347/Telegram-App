import { expect, it } from "vitest";
import type { CrossPromotionPlan, TelegramAdvertiser } from "@telegram-system/shared";
import { findSamePromotion, lastPromotion, matchPartners } from "./partners";

const at = "2026-12-22T17:30:00.000Z";
const plan = (id: string, handle: string, scheduledAt: string, extra: object = {}) => ({
  id, kind: "DIRECT_MUTUAL", status: "ACTIVE", scheduledAt, publisherChannelIds: ["a"],
  advertiser: { id: `crm-${handle}`, displayName: handle.toUpperCase(), telegramUsername: `@${handle}`, photoUrl: null },
  publicationPost: { publisherPlacements: [{ telegramChannelId: "a", scheduledAt }] }, ...extra,
}) as unknown as CrossPromotionPlan;
const client = (id: string, name: string, handle: string | null) => ({ id, displayName: name, telegramUsername: handle, photoUrl: null }) as unknown as TelegramAdvertiser;

const plans = [plan("old", "anna", "2026-11-01T10:00:00.000Z"), plan("new", "boris", at), plan("older", "boris", "2026-10-01T10:00:00.000Z")];

it("puts partners of past promotions first, newest on top, and never repeats one found in the CRM", () => {
  const found = [client("crm-anna", "Anna", "anna"), client("crm-vera", "Vera", "vera")];
  expect(matchPartners(plans, found, "").map(({ name, known }) => [name, known])).toEqual([["BORIS", true], ["ANNA", true], ["Vera", false]]);
  expect(matchPartners(plans, [], "@bor").map(({ name }) => name)).toEqual(["BORIS"]);
});

it("repeats the latest promotion that really went out", () => {
  const draft = plan("draft", "vera", "2027-01-01T10:00:00.000Z", { status: "DRAFT" });
  const own = plan("own", "vera", "2027-01-01T10:00:00.000Z", { kind: "OWN_CHANNELS" });
  expect(lastPromotion([draft, own, ...plans])?.id).toBe("new");
  expect(lastPromotion([draft])).toBeNull();
});

it("finds the same partner in the same channel at the same minute only", () => {
  const partner = { username: "@Boris", advertiserId: null };
  expect(findSamePromotion(plans, partner, [{ channelId: "a", at: Date.parse(at) }])?.id).toBe("new");
  expect(findSamePromotion(plans, partner, [{ channelId: "b", at: Date.parse(at) }])).toBeNull();
  expect(findSamePromotion(plans, partner, [{ channelId: "a", at: Date.parse(at) + 60_000 }])).toBeNull();
  expect(findSamePromotion(plans, { username: "@anna", advertiserId: null }, [{ channelId: "a", at: Date.parse(at) }])).toBeNull();
});
