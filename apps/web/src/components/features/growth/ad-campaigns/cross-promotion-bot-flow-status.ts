import type { useTelegramSystemBotPostFlow } from "@/hooks/use-telegram-system-bot-post-flow";

export type CrossPromotionBotFlow = ReturnType<
  typeof useTelegramSystemBotPostFlow<"single">
>;

export const idleCrossPromotionBotFlow = {
  importStatus: "idle",
  sendStatus: "idle",
  dots: 1,
} as const;

export function crossPromotionBotFlowForTarget(
  flow: CrossPromotionBotFlow,
  activeTarget: string,
  target: string,
) {
  return activeTarget === target ? flow : idleCrossPromotionBotFlow;
}

/** Asks the bot for a post and remembers where it goes, so a reload still puts it in the right place. */
export async function importCrossPromotionPost({ flow, target, previousTarget, setTarget, storageKey }: {
  flow: Pick<CrossPromotionBotFlow, "startImport">;
  target: string;
  previousTarget: string;
  setTarget: (target: string) => void;
  storageKey?: string;
}) {
  setTarget(target);
  if (storageKey) window.localStorage.setItem(storageKey, target);
  if (await flow.startImport()) return;
  // A cancelled Replace dialog must leave the spinner on the actual active
  // post, rather than moving it to the button the user just clicked.
  setTarget(previousTarget);
  if (!storageKey) return;
  if (previousTarget) window.localStorage.setItem(storageKey, previousTarget);
  else window.localStorage.removeItem(storageKey);
}
