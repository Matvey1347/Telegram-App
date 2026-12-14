import { useOptionalI18n } from "@/providers/i18n-provider";

export function CalendarTestBadge() {
  const i18n = useOptionalI18n();
  return (
    <span
      data-testid="calendar-test-badge"
      className="w-fit shrink-0 rounded border border-amber-600/70 bg-amber-950/40 px-1 text-[9px] font-semibold uppercase text-amber-200"
    >
      {i18n?.t("common.test") ?? "Test"}
    </span>
  );
}
