"use client";

import type { TelegramPrivateChannelImportStatus } from "@telegram-system/shared";
import { parseExactTelegramPrivateInvite } from "@telegram-system/shared/telegram-private-invite";
import { Button, FormField, Input, Select } from "@/components/ui/primitives";
import { useI18n } from "@/providers/i18n-provider";
import type { usePrivateChannelImport } from "./use-private-channel-import";

export const privateChannelImportStatusLabels = {
  PENDING: "telegram.channels.privateImport.status.pending",
  RUNNING: "telegram.channels.privateImport.status.running",
  AWAITING_APPROVAL: "telegram.channels.privateImport.status.approval",
  CHECK_REQUIRED: "telegram.channels.privateImport.status.checkRequired",
  SUCCESS: "telegram.channels.privateImport.status.success",
  FAILED: "telegram.channels.privateImport.status.failed",
  CANCELLED: "telegram.channels.privateImport.status.cancelled",
} as const satisfies Record<TelegramPrivateChannelImportStatus, string>;

export function PrivateChannelImportPanel({
  job,
  value,
  retryKey,
  onChange,
  onAccepted,
}: {
  job: ReturnType<typeof usePrivateChannelImport>;
  value: string;
  retryKey: string | undefined;
  onChange: (value: string) => void;
  onAccepted: () => void;
}) {
  const { locale, t } = useI18n();
  const input = parseExactTelegramPrivateInvite(value)?.inviteLink;
  const operation = job.operation;
  const canCheck =
    operation?.status === "AWAITING_APPROVAL" ||
    operation?.status === "CHECK_REQUIRED";
  const canCancel = Boolean(operation?.canCancel);

  const submit = async () => {
    if (!input || !retryKey || !job.ready || job.busy) return;
    try {
      await job.admit(input, retryKey);
      onAccepted();
    } catch {
      // The visible form keeps the input for an explicit retry of this attempt.
    }
  };

  return (
    <div className="space-y-4">
      {job.operations.length > 1 ? (
        <Select
          aria-label={t("telegram.channels.privateImport.history")}
          value={operation?.id ?? ""}
          disabled={job.busy}
          onChange={(event) => job.select(event.target.value)}
        >
          {job.operations.map((entry) => (
            <option key={entry.id} value={entry.id}>
              {new Intl.DateTimeFormat(locale, {
                dateStyle: "short",
                timeStyle: "short",
              }).format(new Date(entry.createdAt))}
              {` · ${t(privateChannelImportStatusLabels[entry.status])}`}
            </option>
          ))}
        </Select>
      ) : null}
      {job.loading && !operation ? (
        <p role="status" className="text-sm text-neutral-400">
          {t("telegram.channels.privateImport.loading")}
        </p>
      ) : null}
      {job.readError || job.actionError ? (
        <p role="alert" className="text-sm text-rose-300">
          {t(
            job.commandExpired
              ? "telegram.channels.privateImport.expired"
              : job.readError
                ? "telegram.channels.privateImport.readError"
                : "telegram.channels.privateImport.actionError",
          )}
        </p>
      ) : null}
      {operation ? (
        <section
          aria-label={t("telegram.channels.privateImport.progress")}
          className="space-y-2 rounded-xl border border-neutral-800 bg-neutral-950/70 p-3"
        >
          <p role="status" className="text-sm font-semibold text-neutral-100">
            {t(privateChannelImportStatusLabels[operation.status])}
          </p>
          {operation.status === "AWAITING_APPROVAL" ? (
            <p className="text-xs text-neutral-400">
              {t("telegram.channels.privateImport.approvalHint")}
            </p>
          ) : null}
          {operation.status === "CHECK_REQUIRED" ? (
            <p className="text-xs text-neutral-400">
              {t("telegram.channels.privateImport.checkHint")}
            </p>
          ) : null}
          {operation.status === "FAILED" ? (
            <p className="text-xs text-rose-300">
              {t(
                operation.errorCode === "DUPLICATE_IDENTITY"
                  ? "telegram.channels.privateImport.duplicateIdentity"
                  : "telegram.channels.privateImport.failedHint",
              )}
            </p>
          ) : null}
          {operation.channelId ? (
            <a
              href={`/telegram/channels/${encodeURIComponent(operation.channelId)}`}
              className="inline-block text-sm text-blue-300 underline underline-offset-2"
            >
              {t("telegram.channels.privateImport.channelLink")}
            </a>
          ) : null}
          {operation.initialSync && (
            <div className="text-xs text-neutral-400 space-y-1">
              <p>{t(`telegram.channels.publicImport.initialSync.${operation.initialSync.stage}`)}</p>
              {operation.initialSync.invitesProcessed !== undefined && <p>{t("telegram.channels.manualSync.linksProcessed")}: {operation.initialSync.invitesProcessed}</p>}
              {operation.initialSync.historyProcessed !== undefined && <p>{operation.initialSync.historyProcessed} {t("telegram.channels.manualSync.chartPoints")}</p>}
              {operation.initialSync.metricsProcessed !== undefined && <p>{t("telegram.channels.manualSync.postsProcessed")}: {operation.initialSync.metricsProcessed}</p>}
            </div>
          )}
          {operation.initialSyncResult === "FAILED" || operation.initialSyncResult === "CANCELLED" ? <p className="text-xs text-neutral-400">{t(`telegram.channels.publicImport.initialSync.${operation.initialSyncResult}`)}</p> : null}
          {job.active ? (
            <p className="text-xs text-neutral-400">
              {t("telegram.channels.privateImport.background")}
            </p>
          ) : null}
        </section>
      ) : null}
      {canCheck || canCancel || job.active || job.readError ? (
        <div className="flex flex-wrap gap-2">
          {job.active || job.readError ? (
            <Button
              type="button"
              variant="secondary"
              disabled={job.checking || job.busy}
              onClick={job.refresh}
            >
              {t("common.refresh")}
            </Button>
          ) : null}
          {operation && canCheck ? (
            <Button
              type="button"
              variant="secondary"
              disabled={job.busy}
              onClick={() => job.check(operation.id)}
            >
              {t("telegram.channels.privateImport.check")}
            </Button>
          ) : null}
          {operation && canCancel ? (
            <Button
              type="button"
              variant="secondary"
              disabled={job.busy}
              onClick={() => job.cancel(operation.id)}
            >
              {t("telegram.channels.privateImport.cancel")}
            </Button>
          ) : null}
        </div>
      ) : null}
      <form
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <FormField
          label={t("telegram.channels.privateImport.input")}
          required
          error={
            value.trim() && !input
              ? t("telegram.channels.privateImport.invalid")
              : undefined
          }
        >
          <Input
            aria-label={t("telegram.channels.privateImport.input")}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            disabled={job.busy}
            autoComplete="off"
            spellCheck={false}
          />
        </FormField>
        <p className="text-xs leading-5 text-neutral-400">
          {t("telegram.channels.privateImport.joinHint")}
        </p>
        <div className="flex justify-end">
          <Button type="submit" disabled={!input || !job.ready || job.busy}>
            {t("telegram.channels.privateImport.start")}
          </Button>
        </div>
      </form>
    </div>
  );
}
