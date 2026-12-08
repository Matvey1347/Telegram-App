"use client";

import { Button, Select } from "@/components/ui/primitives";
import { useOptionalI18n } from "@/providers/i18n-provider";
import type { TelegramManualSyncSection, TelegramManualSyncTargetStatus } from "@telegram-system/shared";
import type { useManualChannelSync } from "./use-manual-channel-sync";

import { initialCommonEnglishCatalog, type TranslationKey } from "@/i18n/catalog";

const statusKeys = {
  PENDING: "status.pending",
  RUNNING: "status.running",
  SUCCESS: "status.success",
  PARTIAL: "status.partial",
  FAILED: "status.failed",
  CANCELLED: "status.cancelled",
} as const satisfies Record<TelegramManualSyncTargetStatus, string>;

type ManualSyncCopy = Extract<TranslationKey, `telegram.channels.manualSync.${string}`>;
export function useManualSyncCopy() {
  const i18n = useOptionalI18n();
  return {
    locale: i18n?.locale ?? "en",
    text: (key: ManualSyncCopy) => i18n?.t(key) ?? initialCommonEnglishCatalog[key],
  };
}

export function ManualChannelSyncPanel({
  sync,
  backgroundSection,
}: {
  sync: ReturnType<typeof useManualChannelSync>;
  backgroundSection?: TelegramManualSyncSection;
}) {
  const { text, locale } = useManualSyncCopy();
  const status = (value: TelegramManualSyncTargetStatus) => text(`telegram.channels.manualSync.${statusKeys[value]}`);
  const operation = sync.operation;
  const sectionLabels: Record<TelegramManualSyncSection, ManualSyncCopy> = { PUBLIC_INFO: "telegram.channels.manualSync.publicSection", BROADCAST_STATS: "telegram.channels.manualSync.statsSection", PUBLIC_INFO_AND_STATS: "telegram.channels.manualSync.mixedSection", POST_METRICS: "telegram.channels.manualSync.metricsSection", HISTORICAL_POSTS: "telegram.channels.manualSync.historySection", AUDIENCE_SNAPSHOT: "telegram.channels.manualSync.audienceSection", INVITE_LINKS: "telegram.channels.manualSync.invitesSection", MANAGED_POSTS: "telegram.channels.manualSync.managedSection", OLDER_METRICS: "telegram.channels.manualSync.olderSection", SELECTION: "telegram.channels.manualSync.selectionSection" };
  const sectionLabel = (section?: TelegramManualSyncSection) => text(sectionLabels[section ?? "PUBLIC_INFO"]);
  if (!backgroundSection && !operation && !sync.readError && !sync.actionError) return null;
  return (
    <section className="space-y-2 rounded-lg border border-neutral-800 bg-neutral-950/55 p-3"
      aria-label={text("telegram.channels.manualSync.title")}>
      {backgroundSection ? (
        <p className="text-xs text-neutral-400">
          {text(backgroundSection === "BROADCAST_STATS" ? "telegram.channels.manualSync.statsBackground" : backgroundSection === "PUBLIC_INFO_AND_STATS" ? "telegram.channels.manualSync.mixedBackground" : backgroundSection === "POST_METRICS" || backgroundSection === "HISTORICAL_POSTS" || backgroundSection === "AUDIENCE_SNAPSHOT" || backgroundSection === "INVITE_LINKS" || backgroundSection === "MANAGED_POSTS" || backgroundSection === "OLDER_METRICS" || backgroundSection === "SELECTION" ? "telegram.channels.manualSync.selectionBackground" : "telegram.channels.manualSync.background")}
        </p>
      ) : null}
      {sync.loading && !operation ? <p role="status" className="text-xs text-neutral-400">{text("telegram.channels.manualSync.loading")}</p> : null}
      {sync.actionError || sync.readError ? (
        <p role="alert" className="text-xs text-rose-300">
          {sync.readError
            ? text("telegram.channels.manualSync.readError")
            : text("telegram.channels.manualSync.actionError")}
        </p>
      ) : null}
      {sync.operations.length > 1 ? (
        <Select aria-label={text("telegram.channels.manualSync.history")}
          value={operation?.id ?? ""} onChange={(event) => sync.select(event.target.value)} disabled={sync.busy}>
          {sync.operations.map((entry) => (
            <option key={entry.id} value={entry.id}>
              {new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" }).format(new Date(entry.acceptedAt))}
              { ` · ${sectionLabel(entry.section)} · ${status(entry.status)} · ${entry.completed}/${entry.total}`}
            </option>
          ))}
        </Select>
      ) : null}
      {sync.anyActive && !sync.active ? <p role="status" className="text-xs text-neutral-400">{text("telegram.channels.manualSync.otherActive")}</p> : null}
      {operation ? (
        <>
          <div className="flex items-center justify-between gap-2 text-sm">
            <span role="status">{sectionLabel(operation.section)} · {status(operation.status)}</span>
            <span className="text-neutral-400">{operation.completed}/{operation.total}</span>
          </div>
          <progress className="h-2 w-full" max={Math.max(1, operation.total)} value={operation.total ? operation.completed : 1}
            aria-label={text("telegram.channels.manualSync.progress")} />
          <p className="text-xs text-neutral-400">
            {text("telegram.channels.manualSync.successful")}: {operation.successful} · {text("telegram.channels.manualSync.partial")}: {operation.partial} · {text("telegram.channels.manualSync.failed")}: {operation.failed} · {text("telegram.channels.manualSync.cancelled")}: {operation.cancelled}
          </p>
          {operation.targets.length ? (
            <ul className="max-h-44 space-y-1 overflow-y-auto text-xs" aria-label={text("telegram.channels.manualSync.results")}>
              {operation.targets.map((item) => (
                <li key={item.id} className="break-words">
                  <a className="text-blue-300 underline underline-offset-2" href={`/telegram/channels/${encodeURIComponent(item.channelId)}`}>{item.channelTitle}</a>
                  {(operation.section === "PUBLIC_INFO_AND_STATS" || operation.section === "SELECTION") && item.section ? <span> · {sectionLabel(item.section)}</span> : null}
                  <span className="text-neutral-400"> · {status(item.status)}{item.subscribersCount != null ? ` · ${item.subscribersCount.toLocaleString(locale)}` : ""}{item.pointsUpserted != null ? ` · ${item.pointsUpserted.toLocaleString(locale)} ${text("telegram.channels.manualSync.chartPoints")}` : ""}</span>
                  {item.processedPosts != null ? <span> · {text("telegram.channels.manualSync.postsProcessed")}: {item.processedPosts}</span> : null}
                  {item.section === "AUDIENCE_SNAPSHOT" && item.snapshotsCreated != null ? <span> · {text("telegram.channels.manualSync.snapshotsCreated")}: {item.snapshotsCreated}</span> : null}
                  {item.processedLinks != null ? <span> · {text("telegram.channels.manualSync.linksProcessed")}: {item.processedLinks}</span> : null}
                  {item.reason ? <p className="text-neutral-400">{item.reason}</p> : null}
                </li>
              ))}
            </ul>
          ) : null}
        </>
      ) : null}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="secondary" onClick={sync.refresh} disabled={sync.checking || sync.busy || !sync.ready}>
          {text("telegram.channels.manualSync.refresh")}
        </Button>
        {sync.active && operation ? (
          <Button variant="secondary" onClick={() => sync.cancel(operation.id)} disabled={sync.busy}>
            {text("telegram.channels.manualSync.cancel")}
          </Button>
        ) : null}
      </div>
    </section>
  );
}
