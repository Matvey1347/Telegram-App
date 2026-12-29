import type { CrossPromotionTargetInput } from "@telegram-system/shared";

/** Local React keys are only part of the API contract for repeated or persisted rows. */
export function wirePromotionTargets(targets: CrossPromotionTargetInput[], saved: CrossPromotionTargetInput[]) {
  const counts = new Map<string, number>();
  for (const target of targets) counts.set(target.telegramChannelId, (counts.get(target.telegramChannelId) ?? 0) + 1);
  const savedIds = new Set(saved.map((target) => target.clientId).filter(Boolean));
  return targets.map((target) => {
    if (!target.clientId || (counts.get(target.telegramChannelId) ?? 0) > 1 || savedIds.has(target.clientId)) return target;
    const result = { ...target };
    delete result.clientId;
    return result;
  });
}
