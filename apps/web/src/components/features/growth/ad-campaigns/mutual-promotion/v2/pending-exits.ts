import type { CrossPromotionChannelPlacementInput, CrossPromotionPendingPlacementInput, TelegramSystemBotPostDraft } from "@telegram-system/shared";
import type { PostAnswer } from "../../cross-promotion-plan-draft";
import { isExplicitLater } from "../../cross-promotion-submit-validation";

/** Keep deferred exits out of the list sent to Telegram. */
export function splitPendingExits<T extends { id: string; post: TelegramSystemBotPostDraft; answer?: PostAnswer; placements: CrossPromotionChannelPlacementInput[] }>(items: T[]) {
  const ready: T[] = [], pending: CrossPromotionPendingPlacementInput[] = [];
  for (const item of items) {
    if (isExplicitLater(item)) pending.push({ clientId: item.id, side: "MINE", placements: item.placements });
    else ready.push(item);
  }
  return { ready, pending };
}
