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

/** Mirrors the API normalizer: accepts pasted forms and returns https://t.me/+hash. */
export function normalizeTelegramInviteLink(value: string) {
  const text = value.trim();
  const tgJoin = /^tg:\/\/join\?invite=([A-Za-z0-9_-]+)$/i.exec(text);
  if (tgJoin) return `https://t.me/+${tgJoin[1]}`;
  const bare = /^\+([A-Za-z0-9_-]+)$/.exec(text);
  if (bare) return `https://t.me/+${bare[1]}`;
  const match =
    /^(?:https?:\/\/)?(?:www\.)?(?:t|telegram)\.me\/(?:\+|joinchat\/)([A-Za-z0-9_-]+)\/?(?:[?#].*)?$/i.exec(
      text,
    );
  return match ? `https://t.me/+${match[1]}` : null;
}

export function isTelegramInviteLink(value: string) {
  return normalizeTelegramInviteLink(value) !== null;
}
