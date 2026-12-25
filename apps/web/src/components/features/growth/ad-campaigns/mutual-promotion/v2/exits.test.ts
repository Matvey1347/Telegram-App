import { describe, expect, it } from "vitest";
import { emptyCrossPromotionPost } from "../../cross-promotion-plan-draft";
import { addExit, changeExit, chosenFormat, commonFormats, exitSlots, toggleDay, withDay, withFormat, withMissingFormats, withPost, withPublishers, withTime, type Exits } from "./exits";

const products = {
  a: [{ id: "a24", name: "1/24" }, { id: "a48", name: "2/48" }],
  b: [{ id: "b24", name: "1/24" }],
  empty: [],
};
const post = (text: string) => ({ ...emptyCrossPromotionPost(), text });
const start: Exits = {
  publisherIds: [], date: "2030-01-10", time: "18:00", publisherSettings: { formatIds: {}, times: {} },
  post: post(""), additionalPublisherPosts: [],
};

describe("exits of a promotion", () => {
  it("offers only formats every channel sells and ignores channels without a price list", () => {
    expect(commonFormats(["a", "b", "empty"], products)).toEqual(["1/24"]);
    const exits = withFormat(withPublishers(start, ["a", "b", "empty"]), "1/24", products);
    expect(exits.publisherSettings.formatIds).toEqual({ a: "a24", b: "b24", empty: "" });
    expect(chosenFormat(exits.publisherIds, exits.publisherSettings, products)).toBe("1/24");
  });

  it("puts a channel added later on every chosen day, with the same time and format", () => {
    let exits = withFormat(withPublishers(start, ["a"]), "1/24", products);
    exits = toggleDay(exits, "2030-01-12", "second");
    exits = withMissingFormats(withPublishers(exits, ["a", "b"]), products, "");
    expect(exitSlots(exits)).toEqual([
      { channelId: "a", date: "2030-01-10", time: "18:00" }, { channelId: "b", date: "2030-01-10", time: "18:00" },
      { channelId: "a", date: "2030-01-12", time: "18:00" }, { channelId: "b", date: "2030-01-12", time: "18:00" },
    ]);
    expect(exits.additionalPublisherPosts[0].settings.formatIds).toEqual({ a: "a24", b: "b24" });
    expect(withMissingFormats(exits, products, "")).toBe(exits);
  });

  it("keeps the other days when the first one is taken off, and allows an empty choice", () => {
    let exits = toggleDay(withPublishers(start, ["a"]), "2030-01-12", "second");
    exits = toggleDay(exits, "2030-01-10", "x");
    expect(exits).toMatchObject({ date: "2030-01-12", additionalPublisherPosts: [] });
    exits = toggleDay(exits, "2030-01-12", "x");
    expect(exits.date).toBe("");
    expect(toggleDay(exits, "2030-01-13", "x")).toMatchObject({ date: "2030-01-13", additionalPublisherPosts: [] });
  });

  it("keeps the repeat days and times while every channel is taken off and another one is picked", () => {
    let exits = addExit(addExit(withPublishers(start, ["a", "b"]), "2030-01-12", "second"), "2030-01-14", "third");
    exits = withPublishers(withPublishers(changeExit(exits, "third", { time: "21:00" }), ["b"]), []);
    expect(exitSlots(exits)).toEqual([]);
    // Days can be changed before a channel is chosen again.
    exits = withTime(changeExit(addExit(exits, "2030-01-16", "fourth"), "second", { date: "2030-01-13" }), "19:00");
    expect(exitSlots(withPublishers(exits, ["c"]))).toEqual([
      { channelId: "c", date: "2030-01-10", time: "19:00" }, { channelId: "c", date: "2030-01-13", time: "19:00" },
      { channelId: "c", date: "2030-01-14", time: "21:00" }, { channelId: "c", date: "2030-01-16", time: "19:00" },
    ]);
  });

  it("never puts a repeat without a day on the first day", () => {
    const exits = changeExit(addExit(withPublishers(start, ["a"]), "2030-01-12", "second"), "second", { date: "" });
    expect(exitSlots(withPublishers(exits, ["b"])).map(({ date }) => date)).toEqual(["2030-01-10", ""]);
  });

  it("moves the repeats that share the time and leaves a repeat with its own time alone", () => {
    let exits = addExit(addExit(withPublishers(start, ["a"]), "2030-01-11", "one"), "2030-01-12", "two");
    exits = withTime(changeExit(exits, "two", { time: "21:00" }), "19:00");
    expect(exitSlots(exits).map(({ time }) => time)).toEqual(["19:00", "19:00", "21:00"]);
    expect(exitSlots(withDay(exits, "2030-02-01"))[0].date).toBe("2030-02-01");
  });

  it("never moves a repeat whose time was set by hand, even when it equals the main time", () => {
    let exits = addExit(addExit(withPublishers(start, ["a"]), "2030-01-11", "own"), "2030-01-12", "follows");
    exits = withTime(changeExit(exits, "own", { time: "18:00" }), "21:00");
    const times = (value: Exits) => exitSlots(value).map(({ time }) => time);
    expect(times(exits)).toEqual(["21:00", "18:00", "21:00"]);
    // The main time comes to the same hour and leaves it again: only the repeat nobody touched follows.
    exits = withTime(withTime(exits, "18:00"), "12:00");
    expect(times(exits)).toEqual(["12:00", "18:00", "12:00"]);
    // Other channels, another day or another post do not make the time anybody's but the person's.
    exits = withPublishers(withPublishers(withPublishers(exits, ["a", "b"]), []), ["c"]);
    exits = changeExit(exits, "own", { date: "2030-01-13", post: post("own") });
    expect(times(withTime(withTime(exits, "18:00"), "09:00"))).toEqual(["09:00", "18:00", "09:00"]);
  });

  it("copies the main post to repeats until a repeat has its own", () => {
    let exits = addExit(addExit(withPublishers(start, ["a"]), "2030-01-11", "one"), "2030-01-12", "two");
    exits = withPost(changeExit(exits, "two", { post: post("own") }), post("main"));
    expect(exits.additionalPublisherPosts.map((item) => item.post.text)).toEqual(["main", "own"]);
  });
});
