
import { AlertTriangle } from "lucide-react";
import { telegramImportRowErrorText } from "@/lib/features/telegram/telegram-posts-i18n";
import { useI18n } from "@/providers/i18n-provider";
import type { FileImportEnd } from "./use-file-import-job";

export function ManagedPostsImportStats({
  parsed,
  successful,
  errors,
}: {
  parsed: number;
  successful: number;
  errors: number;
}) {
  const { t } = useI18n();
  return (
    <div className="grid gap-2 sm:grid-cols-3">
      <ImportStat label={t("telegram.posts.import.parsedRows")} value={parsed} />
      <ImportStat label={t("telegram.posts.import.successful")} value={successful} tone="success" />
      <ImportStat label={t("telegram.posts.import.errors")} value={errors} tone="danger" />
    </div>
  );
}

export function ManagedPostsImportErrors({
  rows,
  count,
}: {
  rows: FileImportEnd["failed"];
  /** The list the server keeps is shorter when many rows have failed. */
  count: number;
}) {
  const { locale, t } = useI18n();
  if (!rows.length) return null;
  return (
    <div className="rounded-lg border border-rose-800/70 bg-rose-950/25 p-3 text-sm text-rose-100">
      <div className="mb-2 flex items-center gap-2 font-medium">
        <AlertTriangle size={16} />
        {t("telegram.posts.import.errorTitle", { count })}
      </div>
      <ul className="space-y-1 text-xs">
        {rows.slice(0, 5).map(({ index, error }) => (
          <li key={index}>
            {t("telegram.posts.import.errorRow", {
              row: index + 1,
              error: telegramImportRowErrorText(error, locale, t),
            })}
          </li>
        ))}
      </ul>
    </div>
  );
}

function ImportStat({
  label,
  value,
  tone = "muted",
}: {
  label: string;
  value: number;
  tone?: "muted" | "success" | "danger";
}) {
  const toneClass = {
    muted: "text-neutral-100",
    success: "text-emerald-200",
    danger: "text-rose-200",
  }[tone];
  return (
    <div className="rounded-lg border border-neutral-800 bg-neutral-950 p-3">
      <div className="text-xs text-neutral-500">{label}</div>
      <div className={`mt-1 text-lg font-semibold ${toneClass}`}>{value}</div>
    </div>
  );
}
