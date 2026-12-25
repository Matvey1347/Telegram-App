"use client";
import { useLeadText } from "./lead-copy";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { ErrorState } from "@/components/ui/primitives";
import { useUiText } from "@/i18n/ui-text";
export function LeadQueryState({
  loading,
  error,
  empty,
  onRetry,
}: {
  loading: boolean;
  error: boolean;
  empty: boolean;
  onRetry: () => void;
}) {
  const tx = useUiText();
  const t = useLeadText();
  const ru = useOptionalI18n()?.locale === "ru";
  if (loading)
    return (
      <div
        role="status"
        aria-busy="true"
        className="animate-pulse rounded-lg border border-neutral-800 bg-neutral-900 p-5"
      >
        {t(tx("Loading Lead Discovery…"))}
      </div>
    );
  if (error)
    return (
      <ErrorState
        text={ru ? "Не удалось загрузить данные" : tx("Lead Discovery could not be loaded")}
        description={ru ? "Проверьте доступ и повторите попытку." : tx("Check access and retry.")}
        onRetry={onRetry}
      />
    );
  if (empty)
    return (
      <p
        role="status"
        className="rounded-lg border border-neutral-800 p-5 text-sm text-neutral-400"
      >
        {t(tx("No records match these filters."))}
      </p>
    );
  return null;
}
