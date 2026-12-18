import {
  classifyPlanSave,
  type CreateCrossPromotionPlanPayload,
  type CrossPromotionPlan,
  type SaveRoute,
} from "@telegram-system/shared";

/**
 * The one save router of the VP form. The classifier names the path; a
 * refused save still goes to the server, which owns the refusal text and the
 * fresh Telegram state (the cached plan may be a minute old).
 */
export function crossPromotionSavePath(
  plan: CrossPromotionPlan | null,
  payload: CreateCrossPromotionPlanPayload,
  now = Date.now(),
): Exclude<SaveRoute, "REFUSE"> {
  const { route } = classifyPlanSave(plan, payload, now);
  return route === "REFUSE" ? "SAVE_HISTORY" : route;
}
