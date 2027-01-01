import { describe, expect, it } from "vitest";
import type { TelegramAdvertiserLink } from "@telegram-system/shared";
import { defaultClientLink } from "./ad-sale-client-link";
import { configuredFirst } from "./v2/new-sale/lead-rotation";

const link = (id: string, channelId: string, extra: Partial<TelegramAdvertiserLink> = {}) =>
  ({ id, channelId, advertiserId: "c1", channelName: id, url: `t.me/${id}`, addedOn: "2027-01-01", archivedAt: null, lastUsedAt: null, plannedAt: null, ...extra }) as TelegramAdvertiserLink;

describe("defaultClientLink", () => {
  it("takes the only link of the channel", () => {
    expect(defaultClientLink([link("a", "ch1"), link("b", "ch2")], "ch1")?.id).toBe("a");
  });

  it("takes the active link when the channel has several: a planned one, else the latest used", () => {
    expect(defaultClientLink([link("a", "ch1", { lastUsedAt: "2026-12-01" }), link("b", "ch1", { plannedAt: "2027-01-05" })], "ch1")?.id).toBe("b");
    expect(defaultClientLink([link("a", "ch1", { lastUsedAt: "2026-11-01" }), link("b", "ch1", { lastUsedAt: "2026-12-01" })], "ch1")?.id).toBe("b");
  });

  it("takes nothing when the channel has no link, and the only link of a client without a channel", () => {
    expect(defaultClientLink([link("a", "ch2")], "ch1")).toBeUndefined();
    expect(defaultClientLink([link("a", "ch2")])?.id).toBe("a");
    expect(defaultClientLink([link("a", "ch1"), link("b", "ch2")])).toBeUndefined();
  });
});

describe("configuredFirst", () => {
  const client = (id: string, hasChannel: boolean, hasPrice: boolean) =>
    ({ id, leadConfiguration: { hasChannel, hasPrice } }) as unknown as Parameters<typeof configuredFirst>[0][number];

  it("keeps the order of the configured clients and puts the unconfigured ones last, in theirs", () => {
    const list = [client("x", false, true), client("a", true, true), client("y", true, false), client("b", true, true)];
    expect(configuredFirst(list).map(item => item.id)).toEqual(["a", "b", "x", "y"]);
  });
});
