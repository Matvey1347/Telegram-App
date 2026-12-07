"use client";

import { useState } from "react";
import { CalendarClock, Check, CircleAlert, RotateCw } from "lucide-react";
import type { RescheduleChannelScheduledPostProgress } from "@telegram-system/shared";
import { Button, Modal } from "@/components/ui/primitives";
import { useI18n } from "@/providers/i18n-provider";
import type { TranslationFunction } from "@/providers/i18n-provider";
import type { TranslationKey } from "@/i18n/catalog";
import { formatDateTime } from "@/lib/date-format";
import { useAppShellWorkspace } from "@/providers/app-shell-workspace";
import {
  useChannelRescheduleBatch,
  useChannelRescheduleBatchPage,
} from "./use-channel-reschedule-batch";

export function RescheduleChannelPostsButton({
  channelId,
  channelTitle,
}: {
  channelId: string;
  channelTitle: string;
}) {
  const { t, locale } = useI18n();
  const workspace = useAppShellWorkspace();
  const timezone = workspace?.availableWorkspaces.find(
    (item) => item.id === workspace.workspaceId,
  )?.timezone;
  const [open, setOpen] = useState(false);
  const job = useChannelRescheduleBatch(open, channelId);
  const receipt = job.operation;
  const [pageSelection, setPageSelection] = useState({
    operationId: "",
    offset: 0,
  });
  const offset =
    receipt?.id === pageSelection.operationId ? pageSelection.offset : 0;
  const page = useChannelRescheduleBatchPage(
    open,
    channelId,
    receipt?.id ?? "",
    offset,
  );
  const items = offset ? (page.data?.items ?? []) : (receipt?.items ?? []);
  return (
    <>
      <Button
        type="button"
        variant="secondary"
        className="h-[42px] shrink-0"
        onClick={() => setOpen(true)}
      >
        <CalendarClock size={17} /> {t("telegram.posts.support.rescheduleAll")}
      </Button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={t("telegram.posts.support.rescheduleAll")}
        size="sm"
      >
        <div className="space-y-4">
          <p className="text-sm text-neutral-300">
            {t("telegram.posts.support.rescheduleConfirm", {
              channel: channelTitle,
            })}
          </p>
          {job.loading && (
            <p className="text-sm text-neutral-400">
              {t("telegram.posts.nativeReschedule.loading")}
            </p>
          )}
          {(job.readError || job.actionError) && (
            <p role="alert" className="text-sm text-amber-300">
              {t("telegram.posts.nativeReschedule.checkRequired")}
            </p>
          )}
          {job.operations.length > 1 && (
            <div className="flex flex-wrap gap-2">
              {job.operations.map((operation) => (
                <Button
                  key={operation.id}
                  type="button"
                  variant="secondary"
                  aria-pressed={receipt?.id === operation.id}
                  onClick={() => job.select(operation.id)}
                >
                  {formatDateTime(operation.createdAt, locale, timezone)} ·{" "}
                  {t(`telegram.posts.rescheduleBatch.${operation.status}`)}
                </Button>
              ))}
            </div>
          )}
          {receipt && (
            <div className="space-y-3" aria-live="polite">
              <p className="text-sm font-medium text-neutral-200">
                {t(`telegram.posts.rescheduleBatch.${receipt.status}`)}
              </p>
              <p className="text-sm text-neutral-300">
                {t("telegram.posts.support.rescheduleProgress", {
                  completed: receipt.completed,
                  total: receipt.total,
                })}
              </p>
              <div
                className="h-1.5 overflow-hidden rounded-full bg-neutral-800"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={receipt.total || 1}
                aria-valuenow={receipt.completed}
                aria-label={t("telegram.posts.support.rescheduleProgress", {
                  completed: receipt.completed,
                  total: receipt.total,
                })}
              >
                <div
                  className="h-full rounded-full bg-blue-500 transition-[width] duration-300"
                  style={{
                    width: `${receipt.total ? (100 * receipt.completed) / receipt.total : 100}%`,
                  }}
                />
              </div>
              <p className="text-sm text-neutral-300">
                {t("telegram.posts.support.rescheduleResult", {
                  rescheduled: receipt.rescheduledCount,
                  drafts: receipt.returnedToDraftCount,
                  published: receipt.alreadyPublishedCount,
                  preserved: receipt.locallyScheduledCount,
                  nativePreserved: receipt.nativelyScheduledCount,
                  failed: receipt.failed,
                })}
              </p>
              {receipt.uncertain > 0 && (
                <p className="text-sm text-amber-300">
                  {t("telegram.posts.rescheduleBatch.uncertain", {
                    count: receipt.uncertain,
                  })}
                </p>
              )}
              <div className="max-h-72 space-y-2 overflow-y-auto">
                {items.map((item) => (
                  <div
                    key={item.postId}
                    className="flex items-start gap-2 border-t border-neutral-800 pt-2 text-sm"
                  >
                    {item.status === "FAILED" || item.status === "UNKNOWN" ? (
                      <CircleAlert
                        size={16}
                        className="mt-0.5 shrink-0 text-amber-300"
                      />
                    ) : item.status === "SUCCESS" ? (
                      <Check
                        size={16}
                        className="mt-0.5 shrink-0 text-emerald-300"
                      />
                    ) : (
                      <RotateCw
                        size={15}
                        className="mt-0.5 shrink-0 text-blue-300"
                      />
                    )}
                    <div className="min-w-0">
                      <p className="truncate text-neutral-100">
                        {item.title || item.postId}
                      </p>
                      {(item.resultScheduledAt || item.originalScheduledAt) && (
                        <p className="text-xs text-neutral-400">
                          {formatDateTime(
                            item.resultScheduledAt || item.originalScheduledAt!,
                            locale,
                            timezone,
                          )}
                        </p>
                      )}
                      <p className="text-xs text-neutral-400">
                        {item.status === "UNKNOWN"
                          ? t("telegram.posts.nativeReschedule.UNKNOWN")
                          : item.resultStage
                            ? progressStageLabel(item.resultStage, t)
                            : t(
                                `telegram.posts.rescheduleBatch.${item.status}`,
                              )}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
              {offset > 0 && page.isPending && (
                <p className="text-xs text-neutral-400">
                  {t("telegram.posts.nativeReschedule.loading")}
                </p>
              )}
              {offset > 0 && page.isError && (
                <p role="alert" className="text-xs text-amber-300">
                  {t("telegram.posts.nativeReschedule.checkRequired")}
                </p>
              )}
              {receipt.total > 100 && (
                <div className="flex items-center justify-between gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={offset === 0}
                    onClick={() =>
                      setPageSelection({
                        operationId: receipt.id,
                        offset: Math.max(0, offset - 100),
                      })
                    }
                  >
                    {t("telegram.posts.rescheduleBatch.previous")}
                  </Button>
                  <span className="text-xs text-neutral-400">
                    {t("telegram.posts.rescheduleBatch.visibleItems", {
                      count: offset + items.length,
                      total: receipt.total,
                    })}
                  </span>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={offset + 100 >= receipt.total}
                    onClick={() =>
                      setPageSelection({
                        operationId: receipt.id,
                        offset: offset + 100,
                      })
                    }
                  >
                    {t("telegram.posts.rescheduleBatch.next")}
                  </Button>
                </div>
              )}
            </div>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            {job.active ||
            job.readError ||
            job.actionError ||
            receipt?.uncertain ? (
              <Button
                type="button"
                variant="secondary"
                disabled={job.checking || job.refreshingHistory}
                onClick={() => {
                  job.refresh();
                  if (offset) void page.refetch();
                }}
              >
                {t("telegram.posts.nativeReschedule.refresh")}
              </Button>
            ) : null}
            {receipt?.canCancel && (
              <Button
                type="button"
                variant="secondary"
                disabled={job.busy}
                onClick={() => job.cancel(receipt.id)}
              >
                {t("telegram.posts.nativeReschedule.cancel")}
              </Button>
            )}
            <Button
              type="button"
              disabled={
                !job.ready ||
                job.loading ||
                job.readError ||
                job.anyActive ||
                job.busy
              }
              onClick={() => void job.admit(undefined).catch(() => undefined)}
            >
              <RotateCw size={16} />
              {t("telegram.posts.support.rescheduleAll")}
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
}

function progressStageLabel(
  stage: RescheduleChannelScheduledPostProgress["stage"],
  t: TranslationFunction,
) {
  const keyByStage: Record<
    RescheduleChannelScheduledPostProgress["stage"],
    TranslationKey
  > = {
    ALREADY_PUBLISHED: "telegram.posts.support.alreadyPublished",
    LOADING_LOCAL_SCHEDULE: "telegram.posts.support.loadingLocalSchedule",
    LOADING_TELEGRAM_SCHEDULE: "telegram.posts.support.loadingTelegramSchedule",
    LOCAL_SCHEDULE_PRESERVED: "telegram.posts.support.localSchedulePreserved",
    NATIVE_SCHEDULE_PRESERVED: "telegram.posts.support.nativeSchedulePreserved",
    RECONCILING_TELEGRAM: "telegram.posts.support.reconcilingTelegram",
    REMOVING_OLD_SCHEDULE: "telegram.posts.support.removingOldSchedule",
    SCHEDULING_AGAIN: "telegram.posts.support.schedulingAgain",
    RETURNING_TO_DRAFT: "telegram.posts.support.returningToDraft",
    RESCHEDULED: "telegram.posts.support.rescheduled",
    DRAFTED: "telegram.posts.support.returnedToDraft",
    FAILED: "telegram.posts.support.reschedulePostFailed",
  };
  return t(keyByStage[stage]);
}
