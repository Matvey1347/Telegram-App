import type {
  CreateCrossPromotionPlanPayload,
  CrossPromotionPlan,
} from "./types/cross-promotion-plans";
import type { CrossPromotionSaveRefusalCode } from "./cross-promotion-save-refusals";

export type SaveOperationKind =
  | "add"
  | "remove"
  | "move"
  | "edit-content"
  | "edit-meta";

/** `unsent`: Telegram still holds the post, so only a Telegram change may touch it. */
export type SaveOperation = {
  kind: SaveOperationKind;
  publicationId?: string;
  telegramChannelId?: string;
  unsent: boolean;
};

/**
 * Which existing safe path carries the whole save: a new plan, the job that
 * replaces every post (nothing is published yet), new future partner posts
 * of a started plan, a record of history in the database, or no path.
 */
export type SaveRoute =
  | "SCHEDULE_NEW"
  | "RESCHEDULE_ALL"
  | "ADD_PLACEMENTS"
  | "SAVE_HISTORY"
  | "REFUSE";

export type SavePlanDecision = {
  route: SaveRoute;
  operations: SaveOperation[];
  refusal?: CrossPromotionSaveRefusalCode;
};

type Slot = {
  publicationId: string;
  telegramChannelId: string;
  scheduledAt: string;
  deleteAt: string | null;
  post: string;
};

const instant = (value: string | null | undefined) =>
  value ? Date.parse(value) : null;
/** The editor shows minutes: a stored time with its seconds cut off is unchanged. */
const sameInstant = (stored: string | null | undefined, sent: string | null | undefined) =>
  instant(stored) === instant(sent) ||
  (instant(stored) !== null &&
    Math.floor(instant(stored)! / 60_000) * 60_000 === instant(sent));

const slotsOf = (post?: CreateCrossPromotionPlanPayload["publicationPost"]) =>
  new Map(
    (post?.publisherPublications ?? []).flatMap((publication) =>
      publication.placements.map((placement): [string, Slot] => [
        `${publication.id}:${placement.telegramChannelId}`,
        {
          publicationId: publication.id,
          telegramChannelId: placement.telegramChannelId,
          scheduledAt: placement.scheduledAt,
          deleteAt: placement.deleteAt ?? null,
          post: JSON.stringify(publication.post),
        },
      ]),
    ),
  );

const metaOf = (plan: CreateCrossPromotionPlanPayload) =>
  JSON.stringify([
    plan.title.trim(),
    plan.kind,
    plan.advertiserId ?? null,
    plan.partnerTelegramUsername?.trim() || null,
    plan.trackingEndsAt ?? null,
    (plan.targets ?? []).map(({ telegramChannelId, promoId, inviteLinkId }) => [
      telegramChannelId,
      promoId ?? null,
      inviteLinkId,
    ]),
  ]);

/**
 * One pure answer to "what does this form change, and which path may carry it":
 * old plan + new form -> operations per slot -> route. Only a slot Telegram
 * still holds (a stored post not yet published) is `unsent`; moving or
 * removing it needs a Telegram change, so such a save is refused with a code
 * from `CROSS_PROMOTION_SAVE_REFUSALS`. Legacy plans without publications
 * are never classified here (no slots to compare).
 */
export function classifyPlanSave(
  plan: CrossPromotionPlan | null,
  next: CreateCrossPromotionPlanPayload,
  now = Date.now(),
): SavePlanDecision {
  if (!plan) return { route: "SCHEDULE_NEW", operations: [] };
  const stored = slotsOf(plan.publicationPost);
  const after = slotsOf(next.publicationPost);
  const unsentKeys = new Set(
    (plan.placementPostIds ?? [])
      .filter((link) => !link.isPublishedInTelegram)
      .map((link) => `${link.publicationId}:${link.telegramChannelId}`),
  );
  const operations: SaveOperation[] = [];
  let noSafeMove = false;
  for (const [key, slot] of after) {
    const before = stored.get(key);
    const ref = {
      publicationId: slot.publicationId,
      telegramChannelId: slot.telegramChannelId,
    };
    if (!before) {
      operations.push({ kind: "add", ...ref, unsent: Date.parse(slot.scheduledAt) > now });
      continue;
    }
    const unsent = unsentKeys.has(key);
    if (!sameInstant(before.scheduledAt, slot.scheduledAt)) {
      operations.push({ kind: "move", ...ref, unsent });
      // A slot whose time has passed without a send (failed) cannot be moved in place.
      if (unsent && Date.parse(before.scheduledAt) <= now) noSafeMove = true;
    }
    else if (!sameInstant(before.deleteAt, slot.deleteAt)) {
      // An earlier deadline could delete a post before it goes out.
      const early = Boolean(slot.deleteAt) && Date.parse(slot.deleteAt!) <= now;
      if (early && unsent) noSafeMove = true;
      operations.push({ kind: early ? "move" : "edit-meta", ...ref, unsent });
    }
    if (before.post !== slot.post)
      operations.push({ kind: "edit-content", ...ref, unsent });
  }
  for (const [key, slot] of stored)
    if (!after.has(key))
      operations.push({
        kind: "remove",
        publicationId: slot.publicationId,
        telegramChannelId: slot.telegramChannelId,
        unsent: unsentKeys.has(key),
      });
  if (metaOf(plan) !== metaOf(next)) operations.push({ kind: "edit-meta", unsent: false });

  if (plan.status === "CANCELLED")
    return { route: "REFUSE", operations, refusal: "CROSS_PROMOTION_PLAN_CANCELLED" };
  // Nothing has been published: the job that replaces every post is safe.
  if (plan.status === "DRAFT" || !(Date.parse(plan.scheduledAt) <= now))
    return { route: "RESCHEDULE_ALL", operations };
  // A time move or a content edit of a future slot goes through Telegram on
  // the added-placements route; only an earlier deadline or a slot already past its time has no safe path.
  if (noSafeMove)
    return {
      route: "REFUSE",
      operations,
      refusal: "CROSS_PROMOTION_UNSENT_SLOT_CHANGE",
    };
  // The server changes the post of a future slot in Telegram (per channel
  // result) on the same route that schedules a new future slot.
  return {
    route: operations.some(
      ({ kind, unsent }) =>
        unsent &&
        (kind === "add" ||
          kind === "remove" ||
          kind === "move" ||
          kind === "edit-content"),
    )
      ? "ADD_PLACEMENTS"
      : "SAVE_HISTORY",
    operations,
  };
}
