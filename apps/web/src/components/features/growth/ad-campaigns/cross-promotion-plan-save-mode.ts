import {
  classifyPlanSave,
  type CreateCrossPromotionPlanPayload,
  type CrossPromotionPlan,
} from "@telegram-system/shared";

export type CrossPromotionSavePath = "SCHEDULE_NEW" | "RESCHEDULE_ALL" | "SAVE_STARTED";

/**
 * The one save router of the VP form. The classifier names the path. A
 * started promotion goes to one server call that records history and
 * schedules any new future partner post in Telegram; a save the classifier
 * refuses goes there too, because the server owns the refusal text and the
 * fresh Telegram state (the cached plan may be a minute old).
 */
export function crossPromotionSavePath(
  plan: CrossPromotionPlan | null,
  payload: CreateCrossPromotionPlanPayload,
  now = Date.now(),
): CrossPromotionSavePath {
  const { route } = classifyPlanSave(plan, payload, now);
  return route === "SCHEDULE_NEW" || route === "RESCHEDULE_ALL" ? route : "SAVE_STARTED";
}
