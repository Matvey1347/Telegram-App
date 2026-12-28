import { normalizeTelegramInviteLink } from "@telegram-system/shared/telegram-invite-link";
import type { TelegramInviteLink } from "@/lib/api-types";
import { currentUiCopy } from "@/lib/ui-i18n";

export function telegramInviteLinkOptionLabel(
  link: Pick<
    TelegramInviteLink,
    | "name"
    | "isPublicForChannel"
    | "isDefaultForChannel"
    | "isDefaultForBot"
    | "isDefaultForBroadcast"
    | "isDefaultForAudienceTransfer"
    | "isDefaultForFolders"
    | "isDefaultForMutualPromotion"
  >,
) {
  const labels = currentUiCopy().inviteLinkUses;
  const uses = [
    link.isDefaultForChannel ? labels.channel : null,
    link.isPublicForChannel ? labels.public : null,
    link.isDefaultForBot ? labels.bot : null,
    link.isDefaultForBroadcast ? labels.broadcast : null,
    link.isDefaultForAudienceTransfer ? labels.audienceTransfer : null,
    link.isDefaultForFolders ? labels.folders : null,
    link.isDefaultForMutualPromotion ? labels.mutualPromotion : null,
  ].filter(Boolean);
  return uses.length ? `${link.name} · ${uses.join(" · ")}` : link.name;
}

export { normalizeTelegramInviteLink } from "@telegram-system/shared/telegram-invite-link";

export function isTelegramInviteLink(value: string) {
  return normalizeTelegramInviteLink(value) !== null;
}
