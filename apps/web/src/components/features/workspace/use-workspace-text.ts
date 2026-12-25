import en from "@/i18n/locales/en/workspace-settings";
import { interpolateTranslation, type TranslationValues } from "@/i18n/types";
import { useOptionalI18n } from "@/providers/i18n-provider";

const SYSTEM_ROLES = {
  OWNER: ["Owner", "common.role.owner"],
  ADMIN: ["Admin", "common.role.admin"],
  MEDIA_BUYER: ["Media buyer", "common.role.mediaBuyer"],
  MEMBER: ["Member", "common.role.member"],
} as const;

/** Texts of the workspace settings screens; English when rendered without a provider. */
export function useWorkspaceText() {
  const i18n = useOptionalI18n();
  const text = (key: keyof typeof en, values?: TranslationValues) =>
    i18n ? i18n.t(key, values) : interpolateTranslation(en[key], values);
  /** A system role keeps its translated name until someone renames it. */
  const roleName = (name: string, systemKey?: string | null) => {
    const system = SYSTEM_ROLES[systemKey?.toUpperCase() as keyof typeof SYSTEM_ROLES];
    return system && system[0].toLowerCase() === name.toLowerCase() ? text(system[1]) : name;
  };
  return { text, roleName };
}
