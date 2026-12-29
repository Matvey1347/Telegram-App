import { describe, expect, it } from "vitest";
import { orderChannels } from "./channel-order";
import { exactNetwork } from "@/lib/features/telegram/exact-network";

const channel = (id: string, currentSubscribersCount?: number) => ({ id, currentSubscribersCount });
const network = (id: string, ...ids: string[]) => ({ id, channels: ids.map((channelId) => ({ id: channelId })) });
const ids = (channels: { id: string }[]) => channels.map(({ id }) => id);

describe("board channel order", () => {
  it("keeps a topic together, larger topics and channels first, whatever wide networks exist", () => {
    const channels = [channel("biz-small", 745), channel("cards", 8569), channel("mentor", 7710), channel("tips", 28680),
      channel("biz", 1937), channel("cards-small", 2707), channel("freud", 12125), channel("day", 25321)];
    const psychology = ["mentor", "freud", "tips", "day"];
    const cards = ["cards", "cards-small"];
    expect(ids(orderChannels(channels, [
      network("system-all", ...ids(channels)),
      network("traffic", ...psychology, ...cards),
      network("psychology", ...psychology),
      network("cards", ...cards),
      network("business", "biz-small", "biz"),
    ]))).toEqual(["tips", "day", "freud", "mentor", "cards", "cards-small", "biz", "biz-small"]);
  });

  it("puts channels without a topic last and ones of unknown size after the known", () => {
    const channels = [channel("new"), channel("huge", 90_000), channel("a", 10), channel("b", 20)];
    expect(ids(orderChannels(channels, [network("topic", "a", "b", "gone")]))).toEqual(["b", "a", "huge", "new"]);
  });

  it("does not take the built-in network of all channels for a topic, even with channels taken out of it", () => {
    const channels = [channel("a", 100), channel("b", 10), channel("c", 90), channel("d", 80)];
    expect(ids(orderChannels(channels, [network("system-all", "a", "b"), network("topic", "a", "c")]))).toEqual(["a", "c", "d", "b"]);
  });

  it("orders by size alone when there are no networks", () => {
    expect(ids(orderChannels([channel("a", 10), channel("b", 20)], [network("system-all", "a", "b")]))).toEqual(["b", "a"]);
    expect(orderChannels([], [])).toEqual([]);
  });
});

it("names the network made of exactly the channels of a deal", () => {
  const net = (id: string, name: string, ids: string[]) => ({ id, name, channels: ids.map((channel) => ({ id: channel, title: channel })) });
  const networks = [net("system-all", "All", ["a", "b"]), net("n1", "Залив", ["a", "b", "test"]), net("n2", "Small", ["a"])];
  expect(exactNetwork(["b", "a"], ["a", "b", "c"], networks)?.name).toBe("Залив");
  expect(exactNetwork(["a", "c"], ["a", "b", "c"], networks)).toBeUndefined();
  expect(exactNetwork(["a"], ["a", "b"], networks)).toBeUndefined();
});
