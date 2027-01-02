"use client";

import { currencyLabel } from "@/lib/features/finance/currency-label";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { Check, ChevronDown, Coins, Languages } from "lucide-react";
import { CURRENCIES, currencyPresentation } from "@telegram-system/shared";
import { useI18n } from "@/providers/i18n-provider";
import { useDismissiblePopover } from "@/hooks/use-dismissible-popover";
import { useFinanceDisplay } from "@/providers/finance-display-provider";
import { LOCALE_OPTIONS, useLocalePreference } from "./use-locale-preference";

export const preferenceTileClass = (selected: boolean) =>
  `flex min-h-10 w-full items-center gap-2 rounded-lg border px-2.5 py-2 text-left text-sm transition hover:bg-neutral-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-60 ${selected ? "border-blue-500 bg-blue-950/30 text-white" : "border-neutral-800 bg-neutral-950/50 text-neutral-200"}`;

/** `children` go under the currency and the language, e.g. the theme of the new design. */
export function LanguageSwitcher({ label, children }: { label?: string; children?: ReactNode } = {}) {
  const { t } = useI18n();
  const { locale, update } = useLocalePreference();
  const [open, setOpen] = useState(false);
  const { currency, canChoose, setCurrency } = useFinanceDisplay();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const panelId = useId();
  useDismissiblePopover({ open, onDismiss: () => setOpen(false), triggerRef: trigger, contentRef: panel });
  useEffect(() => {
    if (open) panel.current?.focus();
  }, [open]);
  const current = LOCALE_OPTIONS.find((option) => option.locale === locale) ?? LOCALE_OPTIONS[0];

  const activeCurrency = currency ? currencyPresentation(currency) : undefined;
  const title = label ?? t("navigation.regionalPreferences");

  return (
    <div className="relative w-fit shrink-0" onBlur={(event) => {
      if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
    }}>
      <button
        ref={trigger}
        type="button"
        aria-label={activeCurrency ? `${title}: ${currencyLabel(activeCurrency.code)}` : title}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen((current) => !current)}
        className="flex h-8 shrink-0 cursor-pointer items-center whitespace-nowrap justify-center gap-2 rounded-lg border border-neutral-800 bg-neutral-900/45 px-2.5 text-sm font-medium transition hover:bg-neutral-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
      >
        <span aria-hidden="true">{activeCurrency?.flag ?? current.flag}</span>
        <span data-language-name={activeCurrency ? undefined : ""}>{activeCurrency ? currencyLabel(activeCurrency.code) : t(current.labelKey)}</span>
        <ChevronDown size={14} aria-hidden="true" className="text-neutral-400" />
      </button>
      {open && (
        <div ref={panel} id={panelId} role="dialog" aria-label={title} tabIndex={-1}
          className="absolute -right-9 top-full z-40 mt-2 w-[min(20rem,calc(100vw-2.75rem))] space-y-3 overflow-y-auto overscroll-contain rounded-xl border border-neutral-700 bg-neutral-900 p-3 shadow-xl outline-none max-h-[calc(100dvh-8rem-env(safe-area-inset-top))]">
          {canChoose && (
            <fieldset>
              <legend className="mb-2 text-sm font-medium">
                <span className="inline-flex items-center gap-2"><Coins size={16} aria-hidden="true" />{t("navigation.displayCurrency")}</span>
              </legend>
              <div className="grid grid-cols-2 gap-2">
                {CURRENCIES.map((code) => {
                  const { flag, symbol } = currencyPresentation(code);
                  const selected = activeCurrency?.code === code;
                  return (
                    <button key={code} type="button" aria-pressed={selected} onClick={() => setCurrency(code)} className={preferenceTileClass(selected)}>
                      <span aria-hidden="true">{flag}</span>
                      <span className="flex-1 whitespace-nowrap font-semibold">{symbol} · {currencyLabel(code)}</span>
                      {selected && <Check size={14} aria-hidden="true" className="shrink-0" />}
                    </button>
                  );
                })}
              </div>
            </fieldset>
          )}
          <fieldset>
            <legend className="mb-2 text-sm font-medium">
              <span className="inline-flex items-center gap-2"><Languages size={16} aria-hidden="true" />{t("navigation.language")}</span>
            </legend>
            <div className="grid grid-cols-2 gap-2">
              {LOCALE_OPTIONS.map((option) => {
                const selected = option.locale === locale;
                return (
                  <button
                    key={option.locale}
                    type="button"
                    aria-pressed={selected}
                    lang={option.locale}
                    disabled={update.isPending}
                    onClick={() => {
                      if (!selected && !update.isPending) update.mutate({ next: option.locale, previous: locale });
                    }}
                    className={preferenceTileClass(selected)}
                  >
                    <span aria-hidden="true">{option.flag}</span>
                    <span className="flex-1">{t(option.labelKey)}</span>
                    {selected && <Check size={14} aria-hidden="true" className="shrink-0" />}
                  </button>
                );
              })}
            </div>
          </fieldset>
          {children}
        </div>
      )}
    </div>
  );
}
