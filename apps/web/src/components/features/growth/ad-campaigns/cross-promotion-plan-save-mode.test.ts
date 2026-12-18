import { describe, expect, it } from "vitest";
import type { CrossPromotionPlan } from "@telegram-system/shared";
import {
  addsUnsentPublication,
  shouldUpdateHistoricalPromotion,
} from "./cross-promotion-plan-save-mode";

const plan = (status: CrossPromotionPlan["status"], scheduledAt: string) =>
  ({ status, scheduledAt }) as CrossPromotionPlan;

describe("shouldUpdateHistoricalPromotion", () => {
  const now = Date.parse("2026-10-27T21:30:00.000Z");

  it("schedules publications for a draft even when its old anchor has passed", () => {
    expect(
      shouldUpdateHistoricalPromotion(
        plan("DRAFT", "2026-10-27T12:13:00.000Z"),
        now,
      ),
    ).toBe(false);
  });

  it("updates metadata for a historical active promotion", () => {
    expect(
      shouldUpdateHistoricalPromotion(
        plan("ACTIVE", "2026-10-26T12:13:00.000Z"),
        now,
      ),
    ).toBe(true);
  });

  it("schedules a future promotion", () => {
    expect(
      shouldUpdateHistoricalPromotion(
        plan("SCHEDULED", "2026-10-30T08:10:00.000Z"),
        now,
      ),
    ).toBe(false);
  });
});

describe("addsUnsentPublication", () => {
  const now = Date.parse("2026-12-18T10:00:00.000Z");
  const slot = (publicationId: string, scheduledAt: string) => ({
    id: publicationId,
    placements: [{ telegramChannelId: "channel-1", scheduledAt }],
  });
  const started = (publications: ReturnType<typeof slot>[]) =>
    ({
      status: "ACTIVE",
      scheduledAt: "2026-12-17T10:00:00.000Z",
      publisherChannelIds: ["channel-1"],
      publicationPost: { publisherPublications: publications },
    }) as unknown as CrossPromotionPlan;
  const saved = started([
    slot("first", "2026-12-17T10:00:00.000Z"),
    slot("second", "2026-12-19T10:00:00.000Z"),
  ]);
  const payload = (publications: ReturnType<typeof slot>[]) =>
    ({ publicationPost: { publisherPublications: publications } }) as never;

  it("is true when the save adds a partner post that is still ahead", () => {
    expect(
      addsUnsentPublication(
        saved,
        payload([
          ...saved.publicationPost.publisherPublications!,
          slot("third", "2026-12-20T10:00:00.000Z"),
        ]),
        now,
      ),
    ).toBe(true);
  });

  it("is false when nothing was added", () => {
    expect(
      addsUnsentPublication(
        saved,
        payload(saved.publicationPost.publisherPublications!),
        now,
      ),
    ).toBe(false);
  });

  it("is false for an added publication that is already in the past", () => {
    expect(
      addsUnsentPublication(
        saved,
        payload([
          ...saved.publicationPost.publisherPublications!,
          slot("third", "2026-12-18T09:00:00.000Z"),
        ]),
        now,
      ),
    ).toBe(false);
  });
});
