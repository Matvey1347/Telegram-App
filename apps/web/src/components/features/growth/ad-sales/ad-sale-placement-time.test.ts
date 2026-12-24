import { expect, it } from "vitest";
import { normalizeAdSaleModalDraft } from "./ad-sale-modal-draft";
import { inheritedPlacementTime, isTimeOpen, isTimeUnanswered, settleOpenTimes } from "./ad-sale-placement-time";
import type { SalePlacementDraft } from "./ad-sale-types";

const item = (date: string, time: string, more: Partial<SalePlacementDraft> = {}) => ({ key: date, channelId: "a", date, time, ...more }) as SalePlacementDraft;
const auto = (time: string, free = true) => ({ autoTime: { time, free } });
const freeOn = (days: Record<string, string[]>) => (dates: string[]) => (days[dates[0]] ?? []).filter((time) => dates.every((date) => days[date]?.includes(time)));

it("moves only the times nobody chose, also when a chosen one equals the suggestion", () => {
  const chosen = item("1", "18:00"), linked = item("3", "10:07", { ...auto("10:07"), telegramPostId: "post" });
  const next = settleOpenTimes([chosen, item("2", "18:00", auto("18:00")), linked], freeOn({ "1": ["12:00"], "2": ["12:00", "14:00"], "3": ["12:00"] }));
  expect(next.map(({ time }) => time)).toEqual(["18:00", "14:00", "10:07"]);
  expect(next[0]).toBe(chosen);
  expect(next[2]).toBe(linked);
});

it("keeps one time for all days while none is chosen, and the same list when nothing changes", () => {
  const days = freeOn({ "1": ["12:00", "21:00"], "2": ["12:00"] });
  const next = settleOpenTimes([item("1", "21:00", auto("21:00")), item("2", "21:00", auto("21:00"))], days);
  expect(next.map(({ time }) => time)).toEqual(["12:00", "12:00"]);
  expect(settleOpenTimes(next, days)).toBe(next);
});

it("takes back the answer when the day turns out to be full or unknown", () => {
  expect(settleOpenTimes([item("1", "18:00", auto("18:00"))], () => []).map(isTimeUnanswered)).toEqual([true]);
});

it("carries a chosen time to the channels of the day, but only proposes it for another day", () => {
  const current = [item("1", "09:30"), item("2", "15:00")], base = { current, channelId: "b", slot: {}, byDay: true };
  expect(inheritedPlacementTime({ ...base, date: "1" })).toEqual({ time: "09:30", autoTime: null });
  expect(inheritedPlacementTime({ ...base, date: "3" })).toEqual({ time: "12:00", ...auto("12:00", false) });
  expect(inheritedPlacementTime({ ...base, current: [item("1", "09:30")], date: "3" })).toEqual({ time: "09:30", ...auto("09:30", false) });
  // The classic window goes on with its default when the days differ.
  expect(inheritedPlacementTime({ ...base, date: "1", byDay: false }).time).toBe("12:00");
});

it("trusts the time of the opened place for that place only", () => {
  const slot = { channelId: "a", date: "1", time: "18:30" }, base = { current: [], slot, byDay: true };
  expect(inheritedPlacementTime({ ...base, channelId: "a", date: "1" })).toEqual({ time: "18:30", autoTime: null });
  expect(inheritedPlacementTime({ ...base, channelId: "b", date: "1" }).autoTime).toBeDefined();
  expect(inheritedPlacementTime({ ...base, channelId: "a", date: "2" }).autoTime).toBeDefined();
});

it("restores a half-typed time as one nobody chose, and a suggested one as suggested", () => {
  const restored = normalizeAdSaleModalDraft({ placements: [item("1", "9:"), item("2", "14:00", auto("14:00"))] })!.placements;
  expect(restored.map(({ time }) => time)).toEqual(["12:00", "14:00"]);
  expect(restored.map(isTimeUnanswered)).toEqual([true, false]);
  expect(restored[1].autoTime).toEqual({ time: "14:00", free: true });
});

/** Closes the draft and opens it again, as the browser storage does. */
const reopen = (...placements: SalePlacementDraft[]) => normalizeAdSaleModalDraft(JSON.parse(JSON.stringify({ placements })))!.placements;

it("asks again for the default 12:00 of an older draft and keeps everything else in it", () => {
  const post = { text: "ad" } as never;
  const [asked, linked] = reopen(item("1", "12:00", { productId: "p", agreedPrice: "70", managedPostDraft: post }), item("2", "12:00", { telegramPostId: "post" }));
  expect(isTimeUnanswered(asked)).toBe(true);
  expect(asked).toMatchObject({ date: "1", channelId: "a", productId: "p", agreedPrice: "70", managedPostDraft: post });
  // A published post brings its own time, noon included.
  expect(linked).toMatchObject({ time: "12:00", telegramPostId: "post" });
  expect(isTimeOpen(linked)).toBe(false);
});

it("keeps any other time of an older draft as the chosen one", () => {
  const [kept] = reopen(item("1", "9:30"));
  expect(kept.time).toBe("09:30");
  expect(isTimeOpen(kept)).toBe(false);
  expect(settleOpenTimes([kept], () => ["18:00"])[0].time).toBe("09:30");
});

it("remembers in the draft that a person chose 12:00", () => {
  const place = inheritedPlacementTime({ current: [], channelId: "a", date: "1", slot: { date: "1", time: "12:00" }, byDay: true });
  const [again] = reopen(...reopen(item("1", "12:00", place)));
  expect(isTimeOpen(again)).toBe(false);
  expect(settleOpenTimes([again], () => ["18:00"])[0].time).toBe("12:00");
});
