"use client";

import { useState } from "react";
import { parseExactTelegramPrivateInvite } from "@telegram-system/shared/telegram-private-invite";
import {
  Button,
  FormField,
  Select,
  Textarea,
} from "@/components/ui/primitives";
import { useI18n } from "@/providers/i18n-provider";
import {
  parsePublicChannelImportLines,
  publicChannelImportStatusLabels,
} from "./public-channel-import-panel";
import { privateChannelImportStatusLabels } from "./private-channel-import-panel";
import type { useMixedChannelImport } from "./use-mixed-channel-import";

function parseMixedLines(raw: string) {
  const inputs: string[] = [];
  const lines = raw
    .split(/\r?\n/)
    .map((value, index) => ({ value: value.trim(), number: index + 1 }))
    .filter((line) => line.value);
  for (const line of lines) {
    const invite = parseExactTelegramPrivateInvite(line.value);
    if (invite) {
      inputs.push(invite.inviteLink);
      continue;
    }
    const parsed = parsePublicChannelImportLines(line.value);
    if (parsed.invalidLine || !parsed.inputs.length)
      return { count: lines.length, invalidLine: line.number, inputs: [] };
    inputs.push(...parsed.inputs);
  }
  return { count: lines.length, invalidLine: undefined, inputs };
}

export function MixedChannelImportPanel({
  job,
}: {
  job: ReturnType<typeof useMixedChannelImport>;
}) {
  const { locale, t } = useI18n();
  const [raw, setRaw] = useState("");
  const parsed = parseMixedLines(raw);
  const fieldError =
    parsed.count > 20
      ? t("telegram.channels.publicImport.limit")
      : parsed.invalidLine
        ? t("telegram.channels.mixedImport.invalid", {
            line: parsed.invalidLine,
          })
        : undefined;
  const operation = job.operation;
  const submit = async () => {
    if (!job.ready || job.busy || !parsed.count || fieldError) return;
    try {
      await job.admit(parsed.inputs);
      setRaw("");
    } catch {
      /* Keep the visible form for the exact retry. */
    }
  };
  return (
    <div className="space-y-4">
      {job.operations.length > 1 ? (
        <Select
          aria-label={t("telegram.channels.mixedImport.history")}
          value={operation?.id ?? ""}
          onChange={(event) => job.select(event.target.value)}
          disabled={job.busy}
        >
          {job.operations.map((entry) => (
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
      {job.loading && !operation ? (
        <p role="status" className="text-sm text-neutral-400">
          {t("telegram.channels.publicImport.loading")}
        </p>
      ) : null}
      {job.readError || job.actionError ? (
        <p role="alert" className="text-sm text-rose-300">
          {t(
            job.commandExpired
              ? "telegram.channels.publicImport.expired"
              : job.readError
                ? "telegram.channels.publicImport.readError"
                : "telegram.channels.publicImport.actionError",
          )}
        </p>
      ) : null}
      {operation ? (
        <section
          aria-label={t("telegram.channels.mixedImport.progress")}
          className="space-y-3 rounded-xl border border-neutral-800 bg-neutral-950/70 p-3"
        >
          <div className="flex items-center justify-between gap-3 text-sm">
            <span role="status">
              {t(publicChannelImportStatusLabels[operation.status])}
            </span>
            <span className="text-neutral-400">
              {operation.completed}/{operation.total}
            </span>
          </div>
          {operation.publicImport?.items.length ? (
            <ul
              className="max-h-44 space-y-1 overflow-y-auto text-xs"
              aria-label={t("telegram.channels.publicImport.results")}
            >
              {operation.publicImport.items.map((item) => (
                <li key={item.input}>
                  {item.status === "IMPORTED" ? (
                    <a
                      href={`/telegram/channels/${encodeURIComponent(item.channelId)}`}
                      className="text-blue-300 underline"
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
                </li>
              ))}
            </ul>
          ) : null}
          {operation.privateImports.length ? (
            <ul className="max-h-56 space-y-2 overflow-y-auto text-xs">
              {operation.privateImports.map((item) => (
                <li
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-2"
                >
                  <div className="space-y-1">
                    <div>
                      {t("telegram.channels.mixedImport.privateItem", {
                        index: item.index,
                      })}{" "}
                      · {t(privateChannelImportStatusLabels[item.status])}
                    </div>
                    {item.status === "SUCCESS" && item.channelId ? (
                      <a
                        href={`/telegram/channels/${encodeURIComponent(item.channelId)}`}
                        className="text-blue-300 underline"
                      >
                        {t("telegram.channels.privateImport.channelLink")}
                      </a>
                    ) : null}
                  </div>
                  {item.status === "AWAITING_APPROVAL" ||
                  item.status === "CHECK_REQUIRED" ? (
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={job.busy}
                      onClick={() => job.check(operation.id, item.id)}
                    >
                      {t("telegram.channels.privateImport.check")}
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
          {job.active ? (
            <p className="text-xs text-neutral-400">
              {t("telegram.channels.publicImport.background")}
            </p>
          ) : null}
        </section>
      ) : null}
      {job.active || job.readError ? (
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="secondary"
            disabled={job.busy || job.checking}
            onClick={job.refresh}
          >
            {t("common.refresh")}
          </Button>
          {operation?.canCancel ? (
            <Button
              type="button"
              variant="secondary"
              disabled={job.busy}
              onClick={() => job.cancel(operation.id)}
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
          label={t("telegram.channels.mixedImport.inputs")}
          required
          error={fieldError}
        >
          <Textarea
            aria-label={t("telegram.channels.mixedImport.inputs")}
            value={raw}
            autoComplete="off"
            onChange={(event) => setRaw(event.target.value)}
            rows={5}
            disabled={job.busy}
          />
        </FormField>
        <div className="flex justify-end">
          <Button
            type="submit"
            disabled={
              !job.ready || job.busy || !parsed.count || Boolean(fieldError)
            }
          >
            {t("telegram.channels.publicImport.start")}
          </Button>
        </div>
      </form>
    </div>
  );
}
