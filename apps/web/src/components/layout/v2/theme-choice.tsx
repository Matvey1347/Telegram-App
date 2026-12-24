"use client";

import { Monitor, Moon, Palette, Sun } from "lucide-react";
import { THEMES } from "@/lib/appearance";
import { useAppearance } from "@/providers/appearance-provider";
import { useI18n } from "@/providers/i18n-provider";
import { preferenceTileClass } from "../language-switcher";
import { useAppearancePreference } from "../use-appearance-preference";

const ICONS = { light: Sun, dark: Moon, system: Monitor };

/** Theme of the new design, the last block of the currency and language popover. */
export function ThemeChoice() {
  const { t } = useI18n();
  const { appearance } = useAppearance();
  const { choose } = useAppearancePreference();
  return (
    <fieldset>
      <legend className="mb-2 text-sm font-medium">
        <span className="inline-flex items-center gap-2"><Palette size={16} aria-hidden="true" />{t("navigation.theme")}</span>
      </legend>
      <div className="grid grid-cols-3 gap-2">
        {THEMES.map((theme) => {
          const Icon = ICONS[theme];
          const selected = appearance.theme === theme;
          return (
            <button key={theme} type="button" aria-pressed={selected} onClick={() => choose({ ...appearance, theme })}
              className={`${preferenceTileClass(selected)} flex-col justify-center !gap-1 !px-1 !text-xs`}>
              <Icon size={16} aria-hidden="true" />{t(`navigation.theme.${theme}`)}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}
