import { describe, expect, it } from "vitest";
import type {
  CreateCrossPromotionPlanPayload,
  CrossPromotionPlan,
} from "@telegram-system/shared";
import {
  localPromotionScheduleInput,
  nativePromotionScheduleInput,
  mixedPromotionScheduleInput,
} from "./cross-promotion-local-reschedule-input";

const original = "2027-01-04T17:10:00.000Z";
const nextTime = "2027-01-04T09:10:00.000Z";
const revision = "2027-01-02T07:19:00.000Z";
function fixture() {
  const placements = ["ch-a", "ch-b"].map((telegramChannelId) => ({
    telegramChannelId,
    scheduledAt: original,
    deleteAt: "2027-01-05T17:10:00.000Z",
    telegramAdProductId: "format",
  }));
  const payload = {
    kind: "DIRECT_MUTUAL",
    title: "Fixture plan",
    publisherChannelIds: ["ch-a", "ch-b"],
    partnerChannelIds: [],
    targets: [],
    publicationPost: {
      title: "Fixture plan",
      text: "Body",
      imageUrls: [],
      buttonRows: [],
      publisherPublications: [
        {
          id: "publication",
          post: {
            title: "Fixture plan",
            text: "Body",
            imageUrls: [],
            buttonRows: [],
          },
          placements,
        },
      ],
    },
    scheduledAt: original,
  } as CreateCrossPromotionPlanPayload;
  const plan = {
    ...payload,
    id: "plan",
    status: "SCHEDULED",
    updatedAt: revision,
    placementPostIds: placements.map((slot) => ({
      telegramChannelId: slot.telegramChannelId,
      managedPostId: `post-${slot.telegramChannelId}`,
      publicationId: "publication",
      schedule: { mode: "LOCAL", scheduledAt: original, updatedAt: revision },
    })),
  } as CrossPromotionPlan;
  const desired: CreateCrossPromotionPlanPayload = {
    ...payload,
    scheduledAt: nextTime,
    publicationPost: {
      ...payload.publicationPost,
      publisherPublications: [
        {
          ...payload.publicationPost.publisherPublications![0],
          placements: placements.map((slot) => ({
            ...slot,
            scheduledAt: nextTime,
            deleteAt: "2027-01-05T09:10:00.000Z",
          })),
        },
      ],
    },
  };
  return { plan, desired };
}

describe("LOCAL promotion schedule command", () => {
  it("captures exact existing identities for the whole plan and one channel", () => {
    const { plan, desired } = fixture();
    const command = localPromotionScheduleInput(plan, desired);
    expect(command).toEqual({
      expectedPlanRevision: revision,
      changes: ["ch-a", "ch-b"].map((channelId) => ({
        publicationId: "publication",
        channelId,
        postId: `post-${channelId}`,
        expectedRevision: revision,
        originalScheduledAt: original,
        scheduledAt: nextTime,
      })),
    });
    expect(
      localPromotionScheduleInput(plan, desired, {
        publicationId: "publication",
        channelId: "ch-b",
      })?.changes,
    ).toEqual([command!.changes[1]]);
  });
  it("captures the same exact manifest for native schedules", () => {
    const { plan, desired } = fixture();
    plan.placementPostIds.forEach((link) => {
      link.schedule!.mode = "TELEGRAM_NATIVE";
    });
    expect(localPromotionScheduleInput(plan, desired)).toBeNull();
    expect(
      nativePromotionScheduleInput(plan, desired)?.changes.map(
        (change) => change.postId,
      ),
    ).toEqual(["post-ch-a", "post-ch-b"]);
  });
  it("captures both modes in one mixed command and preserves single-channel routing", () => {
    const { plan, desired } = fixture();
    plan.placementPostIds[0].schedule!.mode = "TELEGRAM_NATIVE";
    expect(
      mixedPromotionScheduleInput(plan, desired)?.changes.map(
        (change) => change.postId,
      ),
    ).toEqual(["post-ch-a", "post-ch-b"]);
    expect(nativePromotionScheduleInput(plan, desired)).toBeNull();
    expect(localPromotionScheduleInput(plan, desired)).toBeNull();
    expect(
      nativePromotionScheduleInput(plan, desired, {
        publicationId: "publication",
        channelId: "ch-a",
      })?.changes,
    ).toHaveLength(1);
    expect(
      mixedPromotionScheduleInput(plan, desired, {
        publicationId: "publication",
        channelId: "ch-a",
      }),
    ).toBeNull();
  });
  it("does not misclassify native and duration or target changes as LOCAL-only", () => {
    const { plan, desired } = fixture();
    plan.placementPostIds[0].schedule!.mode = "TELEGRAM_NATIVE";
    expect(localPromotionScheduleInput(plan, desired)).toBeNull();
    plan.placementPostIds[0].schedule!.mode = "LOCAL";
    desired.publicationPost.publisherPublications![0].placements[0].deleteAt =
      "2027-01-06T09:10:00.000Z";
    expect(localPromotionScheduleInput(plan, desired)).toBeNull();
    desired.publicationPost.publisherPublications![0].placements[0].deleteAt =
      "2027-01-05T09:10:00.000Z";
    desired.partnerChannelIds = ["other"];
    expect(localPromotionScheduleInput(plan, desired)).toBeNull();
  });
});
