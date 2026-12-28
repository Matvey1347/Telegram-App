import type { PropsWithChildren, ReactElement } from "react";
import { render, type RenderOptions } from "@testing-library/react";
import adSalesCommon from "@/i18n/locales/en/ad-sales/common";
import common from "@/i18n/locales/en/common";
import navigation from "@/i18n/locales/en/navigation";
import auth from "@/i18n/locales/en/auth";
import account from "@/i18n/locales/en/account";
import postsCalendar from "@/i18n/locales/en/telegram/posts/calendar";
import postsCommon from "@/i18n/locales/en/telegram/posts/common";
import postsEditor from "@/i18n/locales/en/telegram/posts/editor";
import postsEditorComponents from "@/i18n/locales/en/telegram/posts/editor-components";
import postsGroups from "@/i18n/locales/en/telegram/posts/groups";
import postsImport from "@/i18n/locales/en/telegram/posts/import";
import adSalesCommonRu from "@/i18n/locales/ru/ad-sales/common";
import commonRu from "@/i18n/locales/ru/common";
import navigationRu from "@/i18n/locales/ru/navigation";
import authRu from "@/i18n/locales/ru/auth";
import accountRu from "@/i18n/locales/ru/account";
import postsCalendarRu from "@/i18n/locales/ru/telegram/posts/calendar";
import postsCommonRu from "@/i18n/locales/ru/telegram/posts/common";
import postsEditorRu from "@/i18n/locales/ru/telegram/posts/editor";
import postsEditorComponentsRu from "@/i18n/locales/ru/telegram/posts/editor-components";
import postsGroupsRu from "@/i18n/locales/ru/telegram/posts/groups";
import postsImportRu from "@/i18n/locales/ru/telegram/posts/import";
import {
  I18nProvider,
  type PreloadedI18nCatalogs,
} from "@/providers/i18n-provider";

const englishCatalogs = {
  common,
  navigation,
  auth,
  account,
  "ad-sales/common": adSalesCommon,
  "telegram/posts/common": postsCommon,
  "telegram/posts/editor": { ...postsEditor, ...postsEditorComponents },
  "telegram/posts/groups": postsGroups,
  "telegram/posts/calendar": postsCalendar,
  "telegram/posts/import": postsImport,
} satisfies PreloadedI18nCatalogs;

const russianCatalogs = {
  common: commonRu,
  navigation: navigationRu,
  auth: authRu,
  account: accountRu,
  "ad-sales/common": adSalesCommonRu,
  "telegram/posts/common": postsCommonRu,
  "telegram/posts/editor": { ...postsEditorRu, ...postsEditorComponentsRu },
  "telegram/posts/groups": postsGroupsRu,
  "telegram/posts/calendar": postsCalendarRu,
  "telegram/posts/import": postsImportRu,
} satisfies PreloadedI18nCatalogs;

export function TestI18nProvider({ children }: PropsWithChildren) {
  return (
    <I18nProvider initialLocale="en" preloadedCatalogs={englishCatalogs}>
      {children}
    </I18nProvider>
  );
}

export function RussianI18nProvider({ children }: PropsWithChildren) {
  return (
    <I18nProvider initialLocale="ru" preloadedCatalogs={russianCatalogs}>
      {children}
    </I18nProvider>
  );
}

export function renderWithI18n(
  ui: ReactElement,
  options?: RenderOptions,
) {
  return render(ui, { wrapper: TestI18nProvider, ...options });
}

/** The interface in Russian: the owner's language and the one most AI Posting tests read. */
export function renderInRussian(ui: ReactElement, options?: RenderOptions) {
  return render(ui, { wrapper: RussianI18nProvider, ...options });
}
