"use client";

import { CURRENCIES, currencyPresentation } from "@telegram-system/shared";
import { useFinanceDisplay } from "@/providers/finance-display-provider";
import { useI18n } from "@/providers/i18n-provider";
import { LOCALE_OPTIONS, useLocalePreference } from "../use-locale-preference";
import styles from "./app-shell-v2.module.css";

/** Language and display currency as chips inside the phone menu; the desktop bar keeps the popover. */
export function RegionalPreferences() {
  const { t } = useI18n();
  const { locale, update } = useLocalePreference();
  const { currency, canChoose, setCurrency } = useFinanceDisplay();
  return (
    <div className={styles.regional}>
      <div role="group" aria-label={t("navigation.language")} className={styles.chips}>
        {LOCALE_OPTIONS.map((option) => (
          <button
            key={option.locale}
            type="button"
            lang={option.locale}
            aria-label={t(option.labelKey)}
            aria-pressed={option.locale === locale}
            disabled={update.isPending}
            onClick={() => option.locale !== locale && update.mutate({ next: option.locale, previous: locale })}
          >
            {option.locale.toUpperCase()}
          </button>
        ))}
      </div>
      {canChoose && (
        <div role="group" aria-label={t("navigation.displayCurrency")} className={styles.chips}>
          {CURRENCIES.map((code) => (
            <button key={code} type="button" aria-label={code} aria-pressed={code === currency} onClick={() => setCurrency(code)}>
              {currencyPresentation(code).symbol}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
