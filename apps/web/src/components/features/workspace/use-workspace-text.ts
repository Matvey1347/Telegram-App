import roles from "@/i18n/locales/en/workspace-roles";
import settings from "@/i18n/locales/en/workspace-settings";
import { interpolateTranslation, type TranslationValues } from "@/i18n/types";
import { useOptionalI18n } from "@/providers/i18n-provider";

const en = { ...settings, ...roles };

export type WorkspaceTextKey = keyof typeof en;
export type WorkspaceText = (key: WorkspaceTextKey, values?: TranslationValues) => string;

export const englishWorkspaceText: WorkspaceText = (key, values) => interpolateTranslation(en[key], values);

/** Names stored in English by the server (every workspace's first roles) and by the presets. */
const DEFAULT_ROLES: Record<string, readonly [WorkspaceTextKey, WorkspaceTextKey?]> = {
  Owner: ["common.role.owner", "common.roles.about.owner"],
  Admin: ["common.role.admin", "common.roles.about.admin"],
  "Media buyer": ["common.role.mediaBuyer", "common.roles.about.mediaBuyer"],
  Member: ["common.role.member", "common.roles.about.member"],
  Investor: ["common.roles.preset.investor"],
  Seller: ["common.roles.preset.seller"],
  "Content manager": ["common.roles.preset.contentManager"],
};
/** A role may be called "constructor": only the listed names count. */
const known = (name: string) => (Object.hasOwn(DEFAULT_ROLES, name) ? DEFAULT_ROLES[name] : undefined);

/** Texts of the workspace settings screens; English when rendered without a provider. */
export function useWorkspaceText() {
  const i18n = useOptionalI18n();
  const text: WorkspaceText = i18n ? i18n.t : englishWorkspaceText;
  /** A default role keeps its translated name and description until someone rewrites them. */
  const roleName = (name: string) => {
    const role = known(name);
    return role ? text(role[0]) : name;
  };
  const roleAbout = (name: string, description: string) => {
    const about = known(name)?.[1];
    return about && englishWorkspaceText(about) === description ? text(about) : description;
  };
  return { text, roleName, roleAbout };
}
