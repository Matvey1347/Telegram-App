import type { CrossPromotionTargetInput } from "@telegram-system/shared";
import type { Promo, TelegramInviteLinkOption } from "@/lib/api";

type Source = { promo?: Promo; inviteLink?: TelegramInviteLinkOption; loading?: boolean; failed?: boolean };

/** Full edits must never construct replacement content from missing or stale sources. */
export function editSourceProblem(targets: readonly CrossPromotionTargetInput[], sources: ReadonlyMap<string, Source>, promoMode: boolean): "loading" | "failed" | null {
  for (const target of targets) {
    const needsPromo = promoMode && Boolean(target.promoId);
    const needsLink = Boolean(target.inviteLinkId);
    if (!needsPromo && !needsLink) continue;
    const source = sources.get(target.telegramChannelId);
    if (!source || source.loading) return "loading";
    if (source.failed || (needsPromo && source.promo?.id !== target.promoId) || (needsLink && source.inviteLink?.id !== target.inviteLinkId)) return "failed";
  }
  return null;
}

export function editSourceMessage(problem: "loading" | "failed", ru: boolean): string {
  if (problem === "loading") return ru ? "Посты и ссылки ещё загружаются. Попробуйте через несколько секунд." : "Posts and links are still loading. Try again in a few seconds.";
  return ru ? "Не удалось загрузить выбранный пост или ссылку. Выберите их ещё раз." : "Could not load the chosen post or link. Choose them again.";
}
