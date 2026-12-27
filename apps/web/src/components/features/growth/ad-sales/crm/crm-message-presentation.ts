import type { CrmMessageListItem } from "@telegram-system/shared";
import type { UiText } from "@/i18n/ui-text";
import { interpolateTranslation } from "@/i18n/types";

export function crmMessageOriginLabel(message: CrmMessageListItem, tx: UiText = (text, values) => interpolateTranslation(text, values)) {
  if (message.origin === "TELEGRAM_SYNC") return tx("Telegram history");
  if (message.origin === "SYSTEM") return tx("System");
  return message.sentByMember ? tx("Manual · Member: {name}", { name: message.sentByMember.name }) : tx("Manual");
}
