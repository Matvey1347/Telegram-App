import type { CrossPromotionPlan } from "@telegram-system/shared";
import { describe, expect, it } from "vitest";
import {
  localTimeExists,
  movablePublications,
  publicationMoveProblems,
  publicationMoveTargetError,
} from "./cross-promotion-publication-time-move";

const now = Date.parse("2026-12-14T10:00:00.000Z");
const at = (minutes: number) => new Date(now + minutes * 60_000).toISOString();

function plan(status: string, times: Array<[string, number[]]>) {
  return {
    status,
    publicationPost: {
      publisherPublications: times.map(([id, offsets]) => ({
        id,
        placements: offsets.map((offset, index) => ({
          telegramChannelId: `ch-${index}`,
          scheduledAt: at(offset),
        })),
      })),
    },
  } as unknown as CrossPromotionPlan;
}

describe("movablePublications", () => {
  it("lists publications more than ten minutes ahead by their earliest time", () => {
    expect(
      movablePublications(plan("SCHEDULED", [["a", [40, 40]], ["b", [5]], ["c", [11]]]), now),
    ).toEqual([
      { id: "a", from: at(40) },
      { id: "c", from: at(11) },
    ]);
  });

  it("skips a publication whose channels are at different times", () => {
    expect(movablePublications(plan("SCHEDULED", [["a", [60, 90]]]), now)).toEqual([]);
  });

  it("treats times a few milliseconds apart as different", () => {
    const base = new Date(at(60)).getTime();
    const apart = {
      status: "SCHEDULED",
      publicationPost: { publisherPublications: [{ id: "a", placements: [
        { telegramChannelId: "x", scheduledAt: new Date(base).toISOString() },
        { telegramChannelId: "y", scheduledAt: new Date(base + 5).toISOString() },
      ] }] },
    } as unknown as CrossPromotionPlan;
    expect(movablePublications(apart, now)).toEqual([]);
  });

  it("offers nothing for a draft, a finished plan or exactly ten minutes", () => {
    expect(movablePublications(plan("DRAFT", [["a", [60]]]), now)).toEqual([]);
    expect(movablePublications(plan("COMPLETED", [["a", [60]]]), now)).toEqual([]);
    expect(movablePublications(plan("SCHEDULED", [["a", [10]]]), now)).toEqual([]);
  });
});

describe("publicationMoveTargetError", () => {
  it("accepts a later time and refuses near, unchanged or missing ones", () => {
    expect(publicationMoveTargetError(at(30), new Date(at(60)), now)).toBeNull();
    expect(publicationMoveTargetError(at(30), new Date(at(10)), now)).toMatch(/ten minutes/);
    expect(publicationMoveTargetError(at(30), new Date(at(30)), now)).toMatch(/current time/);
    expect(publicationMoveTargetError(at(30), null, now)).toMatch(/Choose/);
  });
});

describe("publicationMoveProblems", () => {
  it("separates refused from pending channels", () => {
    const channel = (state: "MOVED" | "PENDING" | "REFUSED") => ({
      telegramChannelId: state, managedPostId: state, state,
      scheduledAt: null, targetAt: at(60), error: null,
    });
    const { refused, pending } = publicationMoveProblems([
      channel("MOVED"), channel("PENDING"), channel("REFUSED"),
    ]);
    expect(refused.map((c) => c.state)).toEqual(["REFUSED"]);
    expect(pending.map((c) => c.state)).toEqual(["PENDING"]);
  });
});

describe("localTimeExists", () => {
  it("rejects a time skipped by the spring clock change", () => {
    const gap = new Date("2027-03-28T01:30:00.000Z"); // 03:30 in Warsaw; 02:30 never happens
    expect(localTimeExists(gap, "02:30", "Europe/Warsaw")).toBe(false);
    expect(localTimeExists(gap, "03:30", "Europe/Warsaw")).toBe(true);
  });
});
