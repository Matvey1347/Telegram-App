import { describe, expect, it } from "vitest";
import { hasRunningSpan, placementStateText } from "./sales-list-model";

const NOW = Date.parse("2026-06-15T10:00:00.000Z"), past = "2026-06-14T10:00:00.000Z", ahead = "2026-06-16T10:00:00.000Z";
const placement = (state: object) => ({ id: "p", telegramChannelId: "c", timezone: "UTC", status: "RESERVED", scheduledAt: ahead, ...state }) as never;
const texts = (state: object, alone?: boolean) => [true, false].map((ru) => placementStateText(placement(state), NOW, ru, alone));
const running = (state: object) => hasRunningSpan([{ placements: [placement(state)] }] as never, NOW);

describe("placementStateText", () => {
  it.each([
    ["without a post, its time passed", { scheduledAt: past }],
    ["without a post, its time ahead", { scheduledAt: ahead }],
    ["with a post", { scheduledAt: ahead, managedPostId: "m" }],
  ])("says that a run marked as missed did not go out: %s", (_, state) => {
    expect(texts({ status: "MISSED", ...state })).toEqual(["не вышло", "not published"]);
  });

  it("keeps a refused post apart from a missed run", () => {
    expect(texts({ status: "MISSED", managedPostId: "m", managedPost: { status: "FAILED" } })).toEqual(["публикация не удалась", "publication failed"]);
  });

  it("says that a post without a planned deletion is out where no pill does", () => {
    const out = { status: "PUBLISHED", scheduledAt: past, publishedAt: past, managedPostId: "m" };
    expect(texts(out, true)).toEqual(["опубликовано, без удаления", "published, stays in the channel"]);
    expect(texts(out)).toEqual(["без удаления", "stays in the channel"]);
  });
});

it("does not count down to a run marked as missed", () => {
  expect(running({})).toBe(true);
  expect(running({ status: "MISSED" })).toBe(false);
});
