import { AsyncLocalStorage } from 'node:async_hooks';

type LegacyPromotionMutationContext = {
  id: string;
  workspaceId: string;
  planId: string;
  markEffect: () => Promise<void>;
};
export const legacyPromotionMutationContext =
  new AsyncLocalStorage<LegacyPromotionMutationContext>();

/** Persist the effect boundary before entering an existing Telegram mutation. */
export async function markLegacyPromotionEffect() {
  await legacyPromotionMutationContext.getStore()?.markEffect();
}
