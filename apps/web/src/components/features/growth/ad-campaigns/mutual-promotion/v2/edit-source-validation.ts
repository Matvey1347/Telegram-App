import type { CrossPromotionTargetInput } from "@telegram-system/shared";
import type { Promo, TelegramInviteLinkOption } from "@/lib/api";

export type EditSource = { promo?: Promo; inviteLink?: TelegramInviteLinkOption; loading?: boolean; failed?: boolean; promoLoading?: boolean; promoFailed?: boolean; linkLoading?: boolean; linkFailed?: boolean };

/** Full edits must never construct replacement content from missing or stale sources. */
export function editSourceProblem(targets: readonly CrossPromotionTargetInput[], sources: ReadonlyMap<string, EditSource>, promoMode: boolean): "loading" | "failed" | null {
  for (const target of targets) {
    const needsPromo = promoMode && Boolean(target.promoId);
    const needsLink = Boolean(target.inviteLinkId);
    if (!needsPromo && !needsLink) continue;
    const source = sources.get(target.clientId ?? target.telegramChannelId);
    if (!source || (needsPromo && (source.promoLoading ?? source.loading)) || (needsLink && (source.linkLoading ?? source.loading))) return "loading";
    if ((needsPromo && ((source.promoFailed ?? source.failed) || source.promo?.id !== target.promoId)) || (needsLink && ((source.linkFailed ?? source.failed) || source.inviteLink?.id !== target.inviteLinkId))) return "failed";
  }
  return null;
}

export function editSourceMessage(problem: "loading" | "failed", ru: boolean): string {
  if (problem === "loading") return ru ? "Посты и ссылки ещё загружаются. Попробуйте через несколько секунд." : "Posts and links are still loading. Try again in a few seconds.";
  return ru ? "Не удалось загрузить выбранный пост или ссылку. Выберите их ещё раз." : "Could not load the chosen post or link. Choose them again.";
}
