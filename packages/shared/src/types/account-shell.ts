import type { AppLocale } from "../i18n/locales";
import type { AppAppearanceKey } from "./appearance";
import type { ResolvedEmoji } from "./resolved-emoji";

/** Compact identity data rendered by the persistent application shell. */
export type AccountShell = {
  id: string;
  workspaceMemberId: string;
  email: string;
  name: string;
  locale: AppLocale;
  /** Design choice saved in the account; null until the user picks one. */
  appearance: AppAppearanceKey | null;
  avatarPresentation: ResolvedEmoji | null;
};
