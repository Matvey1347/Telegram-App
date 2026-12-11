import { normalizeTelegramInviteLink } from "@telegram-system/shared/telegram-invite-link";
import type { TelegramInviteLink } from "@/lib/api-types";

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
  const uses = [
    link.isDefaultForChannel ? "Default" : null,
    link.isPublicForChannel ? "Public" : null,
    link.isDefaultForBot ? "Bot" : null,
    link.isDefaultForBroadcast ? "Broadcast" : null,
    link.isDefaultForAudienceTransfer ? "Audience transfer" : null,
    link.isDefaultForFolders ? "Folders" : null,
    link.isDefaultForMutualPromotion ? "VP" : null,
  ].filter(Boolean);
  return uses.length ? `${link.name} · ${uses.join(" · ")}` : link.name;
}

export { normalizeTelegramInviteLink } from "@telegram-system/shared/telegram-invite-link";

export function isTelegramInviteLink(value: string) {
  return normalizeTelegramInviteLink(value) !== null;
}
