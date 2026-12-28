"use client";

import { timezonePresentations } from "@/lib/timezones";
import { CustomSelect } from "./primitives";
import { uiCopy } from "@/lib/ui-i18n";
import { useOptionalI18n } from "@/providers/i18n-provider";

export function TimezoneSelect({
  value,
  onChange,
  disabled,
}: {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const ui = uiCopy(useOptionalI18n()?.locale);
  return (
    <CustomSelect
      value={value}
      onChange={onChange}
      disabled={disabled}
      placeholder={ui.selectTimezone}
      options={timezonePresentations(value).map((timezone) => ({
        value: timezone.value,
        label: timezone.label,
        meta: timezone.utc,
        iconEmoji: timezone.flag,
      }))}
    />
  );
}
