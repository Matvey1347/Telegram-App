import type { CrossPromotionPlan } from "@telegram-system/shared";
import { channelLocalDateKey, channelLocalTime } from "@/lib/features/growth/telegram-ad-sales";
import { emptyCrossPromotionPost, placementSettingsFromStored, type CrossPromotionModalDraft, type PostAnswer } from "./cross-promotion-plan-draft";
import { hasCrossPromotionPostContent, isExplicitLater } from "./cross-promotion-submit-validation";

const LATER: PostAnswer = { source: "later", laterChosen: true };

/** The open own exits of a promotion saved without any own post. They are its whole own side, so the new window shows them itself. */
export function deferredOwnExits(plan: CrossPromotionPlan | null) {
  const own = plan?.publicationPost.publisherPublications;
  if (!plan || plan.kind !== "DIRECT_MUTUAL" || !own || own.length || plan.placementPostIds?.length) return [];
  return (plan.pendingPlacements ?? []).filter((item) => item.side === "MINE" && item.placements.length);
}

type OwnSide = Pick<CrossPromotionModalDraft, "post" | "mainPublication" | "additionalPublisherPosts" | "date" | "time" | "publisherSettings">;

/** The deferred exits as rows of the form, each still answered "later" under the id of its debt. */
export function deferredOwnSide(plan: CrossPromotionPlan, timezone: string): OwnSide | null {
  const [first, ...rest] = deferredOwnExits(plan);
  if (!first) return null;
  const at = new Date(first.placements[0].scheduledAt);
  return {
    post: emptyCrossPromotionPost(),
    mainPublication: { id: first.id, answer: LATER },
    additionalPublisherPosts: rest.map(({ id, placements }) => ({
      id, post: emptyCrossPromotionPost(), settings: placementSettingsFromStored(placements, timezone), answer: LATER,
    })),
    date: channelLocalDateKey(at, timezone),
    time: channelLocalTime(at, timezone),
    publisherSettings: placementSettingsFromStored(first.placements, timezone),
  };
}

type Exit = { id: string; post: CrossPromotionModalDraft["post"]; answer?: PostAnswer; placements: { telegramChannelId: string; scheduledAt: string; telegramAdProductId?: string | null }[] };

const slotKeys = (placements: Exit["placements"]) => placements
  .map(({ telegramChannelId, scheduledAt, telegramAdProductId }) => JSON.stringify([telegramChannelId, Math.floor(Date.parse(scheduledAt) / 60_000), telegramAdProductId || null])).sort().join();

/** Whether an own exit got a post, moved, appeared or went. Everything else is saved without touching the schedule. */
export function deferredExitsChanged(plan: CrossPromotionPlan, exits: readonly Exit[]) {
  const stored = new Map(deferredOwnExits(plan).map(({ id, placements }) => [id, slotKeys(placements)]));
  return exits.length !== stored.size || exits.some((exit) =>
    !isExplicitLater(exit) || hasCrossPromotionPostContent(exit.post) || stored.get(exit.id) !== slotKeys(exit.placements));
}

export const promotionStarted = (plan: CrossPromotionPlan) => Date.parse(plan.scheduledAt) <= Date.now();
