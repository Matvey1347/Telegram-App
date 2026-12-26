import en from "@/i18n/locales/en/common";
import { useOptionalI18n } from "@/providers/i18n-provider";

type Key = Extract<keyof typeof en, `crmClients.info.${string}` | "common.add" | "common.memberForm.name" | "channelReminders.unassigned" | "crmThread.saveEdit">;
export function useContactInfoText() {
  const i18n = useOptionalI18n();
  return (key: Key) => i18n ? i18n.t(key) : en[key];
}
