import { useState } from "react";
import type { TelegramAdPlacementPostPlan } from "@telegram-system/shared";
import { hasPost, withPost, withSource, type PostValue } from "@/components/features/telegram/post-choice/post-value";
import { usePostChoiceBot } from "@/components/features/telegram/post-choice/use-post-choice-bot";
import type { PlacementManagedPostDraft } from "../placement-post/placement-post-composer";
import type { DealBot } from "./deal-bot-post-view";

const PLANS: Partial<Record<PostValue["source"], TelegramAdPlacementPostPlan>> = { later: "LATER", none: "NONE" };

/** The answer that is stored for a placement: its post, or why there is none. */
export const storedPost = (draft: PlacementManagedPostDraft | null, plan?: TelegramAdPlacementPostPlan | null): PostValue =>
  ({ source: draft || !plan ? "bot" : plan === "NONE" ? "none" : "later", draft });

/** «Add post» on the card has already answered «later»: it starts from the bot. */
export const planToShow = (plan?: TelegramAdPlacementPostPlan | null, adding?: boolean) => adding && plan === "LATER" ? null : plan;

/** The post of a placement of a recorded deal, or of all of them, until it is saved. `owner` also names its wait for the bot. */
export function useDealPost({ owner, bot, context, stored }: { owner: string; bot: DealBot; context: string; stored: () => PostValue }) {
  const [answered, setValue] = useState(stored), [touched, setTouched] = useState(false);
  const change = (update: (current: PostValue) => PostValue) => { setTouched(true); setValue(update); };
  const choice = usePostChoiceBot({
    workspaceId: bot.workspaceId, botUsername: bot.username, connected: bot.connected, context,
    scope: `ad-sale-placement:${owner}`, wholeRow: owner, 
    // Any other answer ends the wait, so a post that comes was asked for last, also before the window was closed.
    onImported: (_row, draft) => change(current => withPost(withSource(current, "bot"), draft)),
  });
  const value = !touched && choice.waitingFor === owner ? withSource(answered, "bot") : answered;
  return {
    owner, bot: choice, value, touched, change, saved: () => setTouched(false),
    /** What to save; nothing where nothing was answered. A post that has not come from the bot is still to be added. */
    answer: (): { draft?: PlacementManagedPostDraft; plan?: TelegramAdPlacementPostPlan; empty?: boolean } => {
      if (!touched) return {};
      if (hasPost(value.draft)) return { draft: value.draft! };
      return value.source === "write" ? { empty: true } : { plan: PLANS[value.source] ?? "LATER" };
    },
  };
}
