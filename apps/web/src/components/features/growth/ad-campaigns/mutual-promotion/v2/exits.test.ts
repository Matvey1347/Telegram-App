import { describe, expect, it } from "vitest";
import { emptyCrossPromotionPost } from "../../cross-promotion-plan-draft";
import { addExit, changeChannel, changePublication, chosenFormat, commonFormat, commonTime, dayHoldsWork, commonFormats, exitSlots, toggleDay, withDay, withFormat, withMissingFormats, publications, removePublication, withPublishers, withTime, type Exits } from "./exits";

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
    exits = withPublishers(withPublishers(changePublication(exits, "third", { time: "21:00" }), ["b"]), []);
    expect(exitSlots(exits)).toEqual([]);
    // Days can be changed before a channel is chosen again.
    exits = withTime(changePublication(addExit(exits, "2030-01-16", "fourth"), "second", { date: "2030-01-13" }), "19:00");
    expect(exitSlots(withPublishers(exits, ["c"]))).toEqual([
      { channelId: "c", date: "2030-01-10", time: "19:00" }, { channelId: "c", date: "2030-01-13", time: "19:00" },
      { channelId: "c", date: "2030-01-14", time: "21:00" }, { channelId: "c", date: "2030-01-16", time: "19:00" },
    ]);
  });

  it("never puts a repeat without a day on the first day", () => {
    const exits = changePublication(addExit(withPublishers(start, ["a"]), "2030-01-12", "second"), "second", { date: "" });
    expect(exitSlots(withPublishers(exits, ["b"])).map(({ date }) => date)).toEqual(["2030-01-10", ""]);
  });

  it("moves the repeats that share the time and leaves a repeat with its own time alone", () => {
    let exits = addExit(addExit(withPublishers(start, ["a"]), "2030-01-11", "one"), "2030-01-12", "two");
    exits = withTime(changePublication(exits, "two", { time: "21:00" }), "19:00");
    expect(exitSlots(exits).map(({ time }) => time)).toEqual(["19:00", "19:00", "21:00"]);
    expect(exitSlots(withDay(exits, "2030-02-01"))[0].date).toBe("2030-02-01");
  });

  it("never moves a repeat whose time was set by hand, even when it equals the main time", () => {
    let exits = addExit(addExit(withPublishers(start, ["a"]), "2030-01-11", "own"), "2030-01-12", "follows");
    exits = withTime(changePublication(exits, "own", { time: "18:00" }), "21:00");
    const times = (value: Exits) => exitSlots(value).map(({ time }) => time);
    expect(times(exits)).toEqual(["21:00", "18:00", "21:00"]);
    // The main time comes to the same hour and leaves it again: only the repeat nobody touched follows.
    exits = withTime(withTime(exits, "18:00"), "12:00");
    expect(times(exits)).toEqual(["12:00", "18:00", "12:00"]);
    // Other channels, another day or another post do not make the time anybody's but the person's.
    exits = withPublishers(withPublishers(withPublishers(exits, ["a", "b"]), []), ["c"]);
    exits = changePublication(exits, "own", { date: "2030-01-13", post: post("own") });
    expect(times(withTime(withTime(exits, "18:00"), "09:00"))).toEqual(["09:00", "18:00", "09:00"]);
  });

  /** Two publications as a saved plan or an older draft opens them: with their own times and without any mark. */
  const loaded = (times: Record<string, string>, main: Record<string, string> = { a: "18:00", b: "18:00" }): Exits => ({
    ...start, publisherIds: ["a", "b"], publisherSettings: { formatIds: {}, dates: { a: "2030-01-10", b: "2030-01-10" }, times: main },
    additionalPublisherPosts: [{ id: "one", post: post("one"), settings: { formatIds: {}, dates: { a: "2030-01-11", b: "2030-01-11" }, times } }],
  });
  const hours = (value: Exits) => exitSlots(value).map(({ time }) => time);

  it("keeps the times of a loaded plan apart, also after the common time came to the same hour", () => {
    let exits = withTime(loaded({ a: "21:00", b: "21:00" }), "20:00");
    expect(hours(exits)).toEqual(["20:00", "20:00", "21:00", "21:00"]);
    exits = withTime(withTime(exits, "21:00"), "09:00");
    expect(hours(exits)).toEqual(["09:00", "09:00", "21:00", "21:00"]);
    // One channel with an hour of its own is a choice as well, in either publication.
    expect(hours(withTime(loaded({ a: "18:00", b: "21:00" }), "20:00"))).toEqual(["20:00", "20:00", "18:00", "21:00"]);
    expect(hours(withTime(loaded({ a: "18:00", b: "18:00" }, { a: "18:00", b: "21:00" }), "20:00"))).toEqual(["18:00", "21:00", "20:00", "20:00"]);
    // Equal times still move together, as before.
    expect(hours(withTime(loaded({ a: "18:00", b: "18:00" }), "20:00"))).toEqual(["20:00", "20:00", "20:00", "20:00"]);
  });

  it("keeps a loaded time of its own when that publication becomes the first one", () => {
    const three = toggleDay(loaded({ a: "21:00", b: "21:00" }), "2030-01-12", "new");
    expect(hours(three)).toEqual(["18:00", "18:00", "21:00", "21:00", "18:00", "18:00"]);
    const rest = toggleDay(three, "2030-01-10", "x");
    expect([hours(rest), commonTime(rest)]).toEqual([["21:00", "21:00", "18:00", "18:00"], "18:00"]);
    expect(hours(withTime(rest, "12:00"))).toEqual(["21:00", "21:00", "12:00", "12:00"]);
    // The same when the first one gets an hour by hand, for itself or for one channel.
    expect(hours(withTime(changePublication(three, "main", { time: "10:00" }), "12:00"))).toEqual(["10:00", "10:00", "21:00", "21:00", "12:00", "12:00"]);
    expect(hours(withTime(changeChannel(three, "main", "b", "times", "10:00"), "12:00"))).toEqual(["18:00", "10:00", "21:00", "21:00", "12:00", "12:00"]);
  });

  it("gives the common format to every publication of a loaded plan, as before", () => {
    const exits = loaded({ a: "18:00", b: "18:00" });
    exits.additionalPublisherPosts[0].settings.formatIds = { a: "a48" };
    expect(publications(withFormat(exits, "1/24", products)).map(({ settings }) => settings.formatIds)).toEqual([{ a: "a24", b: "b24" }, { a: "a24", b: "b24" }]);
  });

  const texts = (value: Exits) => publications(value).map((item) => item.post.text);

  it("gives every publication a post of its own and never copies it by itself", () => {
    let exits = changePublication(withPublishers(start, ["a"]), "main", { post: post("first") });
    exits = addExit(addExit(exits, "2030-01-11", "one"), "2030-01-12", "two");
    expect(texts(exits)).toEqual(["first", "", ""]);
    exits = changePublication(changePublication(exits, "one", { post: post("second") }), "main", { post: post("changed") });
    expect(texts(exits)).toEqual(["changed", "second", ""]);
    expect(texts(changePublication(exits, "gone", { post: post("late") }))).toEqual(texts(exits));
  });

  it("changes the time and format of the first publication without touching the others or the common ones", () => {
    let exits = withFormat(addExit(withPublishers(start, ["a"]), "2030-01-11", "one"), "1/24", products);
    exits = changePublication(exits, "main", { time: "12:00", formatIds: { a: "a48" } });
    expect(exitSlots(exits).map(({ time }) => time)).toEqual(["12:00", "18:00"]);
    expect([commonTime(exits), commonFormat(exits, products)]).toEqual(["18:00", ""]);
    exits = withFormat(withTime(exits, "21:00"), "1/24", products);
    expect(exitSlots(exits).map(({ time }) => time)).toEqual(["12:00", "21:00"]);
    expect(publications(exits).map(({ settings }) => settings.formatIds.a)).toEqual(["a48", "a24"]);
    // Taking the last untouched day off leaves the common time nothing to move but the publication set by hand.
    expect(withTime(removePublication(exits, "one"), "09:00").time).toBe("09:00");
  });

  it("knows when taking a day off erases something entered by hand", () => {
    const two = addExit(withPublishers(start, ["a", "b"]), "2030-01-11", "one"), day = "2030-01-11";
    expect(dayHoldsWork(two, day)).toBe(false);
    for (const patch of [{ post: post("own") }, { time: "09:00" }, { formatIds: { a: "a48" } }]) expect(dayHoldsWork(changePublication(two, "one", patch), day)).toBe(true);
    expect(dayHoldsWork(changeChannel(two, "one", "b", "dates", "2030-01-12"), day)).toBe(true);
    // The only publication keeps its post and time without a day.
    expect(dayHoldsWork(changePublication(withPublishers(start, ["a"]), "main", { post: post("own") }), "2030-01-10")).toBe(false);
  });

  it("moves one channel of one publication", () => {
    const exits = changeChannel(addExit(withPublishers(start, ["a", "b"]), "2030-01-11", "one"), "one", "b", "times", "09:00");
    expect(exitSlots(withTime(exits, "20:00")).map(({ channelId, time }) => channelId + time)).toEqual(["a20:00", "b20:00", "a18:00", "b09:00"]);
  });

  it("keeps what was set by hand when a publication takes the first place", () => {
    let exits = addExit(addExit(withPublishers(start, ["a"]), "2030-01-11", "own"), "2030-01-12", "follows");
    exits = removePublication(changePublication(exits, "own", { time: "18:30", post: post("own") }), "main");
    expect(exits).toMatchObject({ main: { id: "own", timeChosen: true }, date: "2030-01-11", post: { text: "own" } });
    expect(exitSlots(withTime(exits, "21:00")).map(({ time }) => time)).toEqual(["18:30", "21:00"]);
  });
});
