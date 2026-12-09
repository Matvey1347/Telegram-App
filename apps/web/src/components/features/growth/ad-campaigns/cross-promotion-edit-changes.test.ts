import { describe, expect, it } from "vitest";
import type { CrossPromotionPlan } from "@telegram-system/shared";
import type { CreateCrossPromotionPlanPayload } from "@telegram-system/shared";
import {
  onlyPublicationTimesChanged,
  partnerSideChanged,
  promotionScheduleChanged,
} from "./cross-promotion-edit-changes";

const first = "2026-12-08T10:00:00.000Z";
const second = "2026-12-08T15:00:00.000Z";
const slot = (telegramChannelId: string, scheduledAt: string) => ({ telegramChannelId, scheduledAt });
const plan = {
  publisherChannelIds: ["channel-1"],
  scheduledAt: first,
  publicationPost: {
    publisherPublications: [
      { id: "publisher-1", placements: [slot("channel-1", first)] },
      { id: "publisher-2", placements: [slot("channel-1", second)] },
    ],
  },
} as unknown as CrossPromotionPlan;

describe("onlyPublicationTimesChanged", () => {
  it("routes a moved publication to the Telegram reschedule path", () => {
    const desired = [
      { id: "publisher-1", placements: [slot("channel-1", "2026-12-08T10:30:00.000Z")] },
      { id: "publisher-2", placements: [slot("channel-1", second)] },
    ];
    expect(onlyPublicationTimesChanged(plan, desired)).toBe(true);
  });

  it("does not treat an unchanged schedule as a move", () => {
    const desired = [
      { id: "publisher-1", placements: [slot("channel-1", first)] },
      { id: "publisher-2", placements: [slot("channel-1", second)] },
    ];
    expect(promotionScheduleChanged(plan, desired)).toBe(false);
    expect(onlyPublicationTimesChanged(plan, desired)).toBe(false);
  });

  it("leaves channel changes to the full replacement flow", () => {
    const desired = [
      { id: "publisher-1", placements: [slot("channel-2", "2026-12-08T10:30:00.000Z")] },
      { id: "publisher-2", placements: [slot("channel-1", second)] },
    ];
    expect(onlyPublicationTimesChanged(plan, desired)).toBe(false);
  });
});

describe("partnerSideChanged", () => {
  const payload = (partnerPlacements: { telegramChannelId: string; scheduledAt: string }[]) =>
    ({ publicationPost: { ...plan.publicationPost, partnerPlacements } }) as unknown as CreateCrossPromotionPlanPayload;

  it("keeps a move with partner-time edits on the full save path", () => {
    expect(partnerSideChanged(plan, payload([]))).toBe(false);
    expect(partnerSideChanged(plan, payload([slot("partner-1", second)]))).toBe(true);
  });
});

describe("time-only routing guards", () => {
  it("sends a new auto-delete duration through the full save", () => {
    const withDuration = { ...slot("channel-1", "2026-12-08T10:30:00.000Z"), deleteAt: "2026-12-10T10:30:00.000Z" };
    const desired = [
      { id: "publisher-1", placements: [withDuration] },
      { id: "publisher-2", placements: [slot("channel-1", second)] },
    ];
    expect(onlyPublicationTimesChanged(plan, desired)).toBe(false);
  });

  it("treats an edited partner post as a partner-side change", () => {
    const edited = {
      publicationPost: { ...plan.publicationPost, partnerPublicationPost: { title: "", text: "", imageUrls: ["new.jpg"], buttonRows: [] } },
    } as unknown as CreateCrossPromotionPlanPayload;
    expect(partnerSideChanged(plan, edited)).toBe(true);
  });
});
