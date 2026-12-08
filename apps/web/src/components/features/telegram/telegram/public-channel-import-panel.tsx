"use client";

import { useState } from "react";
import type { TelegramPublicChannelImportStatus } from "@telegram-system/shared";
import {
  Button,
  FormField,
  Input,
  Select,
  Textarea,
} from "@/components/ui/primitives";
import { useI18n } from "@/providers/i18n-provider";
import type { usePublicChannelImport } from "./use-public-channel-import";
import { isPrivateInviteInput } from "./private-invite-input";

const MAX_CHANNELS = 20;
const username = /^@?([a-z][a-z0-9_]{3,31})$/i;
const publicLink =
  /^(?:https?:\/\/)?(?:www\.)?(?:t\.me|telegram\.me)\/([a-z][a-z0-9_]{3,31})\/?$/i;
export const publicChannelImportStatusLabels = {
  PENDING: "telegram.channels.publicImport.status.pending",
  RUNNING: "telegram.channels.publicImport.status.running",
  SUCCESS: "telegram.channels.publicImport.status.success",
  PARTIAL: "telegram.channels.publicImport.status.partial",
  FAILED: "telegram.channels.publicImport.status.failed",
  CANCELLED: "telegram.channels.publicImport.status.cancelled",
} as const satisfies Record<TelegramPublicChannelImportStatus, string>;

export function parsePublicChannelImportLines(raw: string) {
  const lines = raw
    .split(/\r?\n/)
    .map((line, index) => ({ value: line.trim(), number: index + 1 }))
    .filter(({ value }) => value);
  const inputs: string[] = [];
  for (const line of lines) {
    const name = (username.exec(line.value) ??
      publicLink.exec(line.value))?.[1];
    if (
      line.value.length > 300 ||
      (!name &&
        (/^(?:@|\+(?!\s)|[\w+.-]+:\/|tg:)/i.test(line.value) ||
          /(?:t\.me|telegram\.me)\//i.test(line.value)))
    )
      return { invalidLine: line.number, count: lines.length, inputs: [] };
    inputs.push(name ? `@${name.toLowerCase()}` : line.value);
  }
  return { invalidLine: undefined, count: lines.length, inputs };
}

export function PublicChannelImportPanel({
  batch,
  single,
}: {
  batch: ReturnType<typeof usePublicChannelImport>;
  single?: {
    value: string;
    onChange(value: string): void;
    onPrivateInvite(value: string): void;
    onClose(): void;
  };
}) {
  const { locale, t } = useI18n();
  const [batchRaw, setBatchRaw] = useState("");
  const raw = single ? single.value : batchRaw;
  const setRaw = single ? single.onChange : setBatchRaw;
  const privateInvite = Boolean(single && isPrivateInviteInput(raw));
  const operation = batch.operation;
  const { count, invalidLine, inputs } = parsePublicChannelImportLines(raw);
  const fieldError = privateInvite
    ? undefined
    : count > MAX_CHANNELS
      ? t("telegram.channels.publicImport.limit")
      : invalidLine
        ? t("telegram.channels.publicImport.invalid", { line: invalidLine })
        : undefined;

  const submit = async () => {
    if (single && privateInvite) {
      single.onPrivateInvite(raw);
      return;
    }
    if (!batch.ready || batch.busy || !count || fieldError) return;
    try {
      await batch.admit(inputs, Boolean(single));
      setRaw("");
    } catch {
      // Keep the text available for an explicit retry of the same command.
    }
  };

  return (
    <div className="space-y-4">
      {batch.operations.length > 1 ? (
        <Select
          aria-label={t("telegram.channels.publicImport.history")}
          value={operation?.id ?? ""}
          onChange={(event) => batch.select(event.target.value)}
          disabled={batch.busy}
        >
          {batch.operations.map((entry) => (
            <option key={entry.id} value={entry.id}>
              {new Intl.DateTimeFormat(locale, {
                dateStyle: "short",
                timeStyle: "short",
              }).format(new Date(entry.createdAt))}
              {` · ${t(publicChannelImportStatusLabels[entry.status])} · ${entry.completed}/${entry.total}`}
            </option>
          ))}
        </Select>
      ) : null}
      {batch.loading && !operation ? (
        <p role="status" className="text-sm text-neutral-400">
          {t("telegram.channels.publicImport.loading")}
        </p>
      ) : null}
      {batch.readError || batch.actionError ? (
        <p role="alert" className="text-sm text-rose-300">
          {t(
            batch.commandExpired
              ? "telegram.channels.publicImport.expired"
              : batch.readError
                ? "telegram.channels.publicImport.readError"
                : "telegram.channels.publicImport.actionError",
          )}
        </p>
      ) : null}
      {operation ? (
        <section
          aria-label={t("telegram.channels.publicImport.progress")}
          className="space-y-2 rounded-xl border border-neutral-800 bg-neutral-950/70 p-3"
        >
          <div className="flex items-center justify-between gap-3 text-sm">
            <span role="status">
              {t(publicChannelImportStatusLabels[operation.status])}
            </span>
            <span className="text-neutral-400">
              {operation.completed}/{operation.total}
            </span>
          </div>
          {operation.initialSync ? (
            <div className="space-y-1 text-xs text-neutral-300">
              <a
                href={`/telegram/channels/${encodeURIComponent(operation.initialSync.channelId)}`}
                className="text-blue-300 underline"
              >
                {t("telegram.channels.publicImport.initialSync.channel")}
              </a>
              <p>
                {t(
                  `telegram.channels.publicImport.initialSync.${operation.initialSync.stage}`,
                )}
              </p>
              {operation.initialSync.invitesProcessed !== undefined && <p>{t("telegram.channels.manualSync.linksProcessed")}: {operation.initialSync.invitesProcessed}</p>}
              {operation.initialSync.historyProcessed !== undefined && <p>{operation.initialSync.historyProcessed} {t("telegram.channels.manualSync.chartPoints")}</p>}
              {operation.initialSync.metricsProcessed !== undefined && <p>{t("telegram.channels.manualSync.postsProcessed")}: {operation.initialSync.metricsProcessed}</p>}
            </div>
          ) : null}
          {operation.items.length ? (
            <ul
              className="max-h-44 space-y-1 overflow-y-auto text-xs"
              aria-label={t("telegram.channels.publicImport.results")}
            >
              {operation.items.map((item, index) => (
                <li key={`${item.input}:${index}`} className="break-words">
                  {item.status === "IMPORTED" ? (
                    <a
                      href={`/telegram/channels/${encodeURIComponent(item.channelId)}`}
                      className="text-blue-300 underline underline-offset-2"
                    >
                      {t("telegram.channels.publicImport.channelLink", {
                        input: item.input,
                      })}
                    </a>
                  ) : (
                    <span className="text-rose-300">
                      {item.input}: {item.error}
                    </span>
                  )}
                  {item.status === "IMPORTED" &&
                  item.initialSync &&
                  item.initialSync !== "SUCCESS" ? (
                    <span className="ml-2 text-amber-300">
                      {t(
                        `telegram.channels.publicImport.initialSync.${item.initialSync}`,
                      )}
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
          {batch.active ? (
            <p className="text-xs text-neutral-400">
              {t("telegram.channels.publicImport.background")}
            </p>
          ) : null}
        </section>
      ) : null}
      {batch.active || batch.readError ? (
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="secondary"
            disabled={batch.checking || batch.busy}
            onClick={batch.refresh}
          >
            {t("common.refresh")}
          </Button>
          {operation && batch.active ? (
            <Button
              type="button"
              variant="secondary"
              disabled={batch.busy}
              onClick={() => batch.cancel(operation.id)}
            >
              {t("telegram.channels.publicImport.cancel")}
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
          label={
            single
              ? "Username, Telegram link, invite link or exact title"
              : t("telegram.channels.publicImport.inputs")
          }
          required
          error={fieldError}
        >
          {single ? (
            <Input
              autoComplete="off"
              value={raw}
              onChange={(event) => setRaw(event.target.value)}
              onPaste={(event) => {
                const value = event.clipboardData.getData("text/plain");
                if (!isPrivateInviteInput(value)) return;
                event.preventDefault();
                single.onPrivateInvite(value);
              }}
              placeholder="@channel, https://t.me/channel, https://t.me/+invite or Channel title"
              disabled={batch.busy}
            />
          ) : (
            <Textarea
              aria-label={t("telegram.channels.publicImport.inputs")}
              placeholder={"@example_channel\nhttps://t.me/another_channel"}
              value={raw}
              onChange={(event) => setRaw(event.target.value)}
              rows={5}
              disabled={batch.busy}
            />
          )}
        </FormField>
        {single ? (
          <p className="text-xs leading-5 text-slate-400">
            {t("telegram.channels.privateImport.singleHint")}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          {single ? (
            <Button variant="secondary" type="button" onClick={single.onClose}>
              Cancel
            </Button>
          ) : null}
          <Button
            type="submit"
            disabled={
              batch.busy ||
              !count ||
              (!privateInvite && (!batch.ready || Boolean(fieldError)))
            }
          >
            {single ? "Import" : t("telegram.channels.publicImport.start")}
          </Button>
        </div>
      </form>
    </div>
  );
}
