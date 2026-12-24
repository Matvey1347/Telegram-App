"use client";

import { Check } from "lucide-react";
import { useAppearancePreference } from "@/components/layout/use-appearance-preference";
import { useNewDesignUrl } from "@/components/navigation/new-design-context";
import { Card } from "@/components/ui/primitives";
import { SYSTEM_BRAND } from "@/lib/app-brand";
import { DESIGNS, THEMES } from "@/lib/appearance";
import { useAppearance } from "@/providers/appearance-provider";
import { useI18n } from "@/providers/i18n-provider";

const optionClass = (selected: boolean) =>
  `flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 text-left text-sm transition ${
    selected
      ? "border-blue-500 bg-blue-950/30 text-white"
      : "border-neutral-700 text-neutral-300 hover:bg-neutral-800"
  }`;

/** Lets the user switch between the current design and the redesign, then pick its theme. */
export function AppearanceSettings() {
  const { t } = useI18n();
  const { appearance } = useAppearance();
  const { choose } = useAppearancePreference();
  const newDesignUrl = useNewDesignUrl();

  return (
    <Card className="mt-4 max-w-3xl space-y-4">
      <div>
        <h3 className="font-semibold text-white">{t("account.appearance.title")}</h3>
        <p className="mt-0.5 text-xs text-neutral-500">{t("account.appearance.description")}</p>
      </div>
      {!newDesignUrl && <div role="group" aria-label={t("account.appearance.title")} className="grid gap-2 sm:grid-cols-2">
        {DESIGNS.map((design) => {
          const selected = appearance.design === design;
          return (
            <button key={design} type="button" aria-pressed={selected} className={optionClass(selected)}
              onClick={() => choose({ ...appearance, design })}>
              <img src={design === "v2" ? SYSTEM_BRAND.v2Mark : "/brand/nexeloq-icon-v2-192.png"} alt="" className="size-9 shrink-0 rounded-lg" />
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{t(`account.appearance.${design}`)}</span>
                <span className="block text-xs text-neutral-500">{t(`account.appearance.${design}Hint`)}</span>
              </span>
              {selected && <Check size={16} aria-hidden="true" className="shrink-0" />}
            </button>
          );
        })}
      </div>}
      {appearance.design === "v2" && (
        <div role="group" aria-label={t("account.appearance.theme")} className="grid grid-cols-3 gap-2">
          {THEMES.map((theme) => (
            <button key={theme} type="button" aria-pressed={appearance.theme === theme}
              className={`${optionClass(appearance.theme === theme)} justify-center text-center`}
              onClick={() => choose({ ...appearance, theme })}>
              {t(`account.appearance.${theme}`)}
            </button>
          ))}
        </div>
      )}
    </Card>
  );
}
