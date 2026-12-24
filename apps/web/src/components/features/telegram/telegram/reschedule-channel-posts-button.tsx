"use client";

import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CalendarClock, Check, CircleAlert, RotateCw } from "lucide-react";
import type { RescheduleChannelScheduledPostProgress } from "@telegram-system/shared";
import { Button, Modal } from "@/components/ui/primitives";
import { telegramChannelsApi } from "@/lib/api";
import { telegramPostKeys } from "@/lib/query-keys";
import { useI18n } from "@/providers/i18n-provider";
import type { TranslationFunction } from "@/providers/i18n-provider";
import type { TranslationKey } from "@/i18n/catalog";
import { useAppToast } from "@/providers/toast-provider";
import { useModalAction } from "@/hooks/use-modal-action";
import { invalidateManagedPostScheduleReads } from "./managed-post-cache";

// Share one Telegram queue/history snapshot across a bounded operation.
const RESCHEDULE_BATCH_SIZE = 100;

export function RescheduleChannelPostsButton({
  channelId,
  channelTitle,
}: {
  channelId: string;
  channelTitle: string;
}) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const { pushToast } = useAppToast();
  const action = useModalAction();
  const [open, setOpen] = useState(false);
  const [errorText, setErrorText] = useState("");
  const [progress, setProgress] = useState<
    RescheduleChannelScheduledPostProgress[]
  >([]);
  const [progressCurrent, setProgressCurrent] = useState(0);
  const [progressTotal, setProgressTotal] = useState(0);
  const [lastHeartbeatAt, setLastHeartbeatAt] = useState<number | null>(null);
  const pendingPostIds = useRef<string[] | null>(null);
  const nextPostIndex = useRef(0);
  const pending = action.pending;
  const execute = async () => {
    if (!pendingPostIds.current) {
      setProgress([]);
      setProgressCurrent(0);
      setLastHeartbeatAt(null);
      const plan =
        await telegramChannelsApi.listChannelRescheduleCandidates(channelId);
      pendingPostIds.current = plan.postIds;
      nextPostIndex.current = 0;
      setProgressTotal(plan.postIds.length);
    }
    const postIds = pendingPostIds.current;
    setProgressTotal(postIds.length);
    setProgressCurrent(nextPostIndex.current);
    setLastHeartbeatAt(null);
    const aggregate = {
      action: "RESCHEDULE_CHANNEL_SCHEDULED_POSTS" as const,
      channelId,
      rescheduledCount: 0,
      returnedToDraftCount: 0,
      alreadyPublishedCount: 0,
      locallyScheduledCount: 0,
      nativelyScheduledCount: 0,
      failedCount: 0,
      failedPostIds: [] as string[],
    };
    if (!postIds.length) return aggregate;

    for (
      let start = nextPostIndex.current;
      start < postIds.length;
      start += RESCHEDULE_BATCH_SIZE
    ) {
      const batch = postIds.slice(start, start + RESCHEDULE_BATCH_SIZE);
      const result = await telegramChannelsApi.rescheduleChannelScheduledPosts(
        channelId,
        batch,
        (item, currentCount) => {
          setProgressCurrent((current) =>
            Math.max(current, start + currentCount),
          );
          setProgress((current) => {
            if (!item.postId)
              return [...current.filter((entry) => entry.postId), item];
            const existing = current.findIndex(
              (entry) => entry.postId === item.postId,
            );
            if (existing < 0) return [...current, item];
            return current.map((entry, index) =>
              index === existing ? item : entry,
            );
          });
        },
        { onHeartbeat: () => setLastHeartbeatAt(Date.now()) },
      );
      if (result.results?.length)
        setProgress((current) => {
          const outcomes = new Map(
            current
              .filter((entry) => entry.postId)
              .map((entry) => [entry.postId, entry]),
          );
          result.results!.forEach((entry) => outcomes.set(entry.postId, entry));
          return [...outcomes.values()];
        });
      setProgressCurrent(start + batch.length);
      aggregate.rescheduledCount += result.rescheduledCount;
      aggregate.returnedToDraftCount += result.returnedToDraftCount;
      aggregate.alreadyPublishedCount += result.alreadyPublishedCount;
      aggregate.locallyScheduledCount += result.locallyScheduledCount;
      aggregate.nativelyScheduledCount += result.nativelyScheduledCount ?? 0;
      aggregate.failedCount += result.failedCount;
      aggregate.failedPostIds.push(...result.failedPostIds);
      nextPostIndex.current = start + batch.length;
    }
    pendingPostIds.current = aggregate.failedPostIds.length
      ? aggregate.failedPostIds
      : null;
    nextPostIndex.current = 0;
    return aggregate;
  };

  const invalidateReads = () =>
    Promise.all([
      queryClient.invalidateQueries({
        queryKey: telegramPostKeys.managedLists(channelId),
      }),
      invalidateManagedPostScheduleReads(queryClient, channelId),
      queryClient.invalidateQueries({
        queryKey: telegramPostKeys.managedHistories(channelId),
      }),
      queryClient.invalidateQueries({
        queryKey: telegramPostKeys.linkTargets(channelId),
      }),
      queryClient.invalidateQueries({
        queryKey: telegramPostKeys.postGroups(channelId),
      }),
    ]);

  const resultMessage = (result: Awaited<ReturnType<typeof execute>>) =>
    t("telegram.posts.support.rescheduleResult", {
      rescheduled: result.rescheduledCount,
      drafts: result.returnedToDraftCount,
      published: result.alreadyPublishedCount,
      preserved: result.locallyScheduledCount,
      nativePreserved: result.nativelyScheduledCount,
      failed: result.failedCount,
    });

  const close = () => {
    if (action.pending) return;
    setOpen(false);
    setErrorText("");
    if (!pendingPostIds.current) {
      setProgress([]);
      setProgressCurrent(0);
      setProgressTotal(0);
    }
  };

  const start = async () => {
    setErrorText("");
    const outcome = await action.run(
      async () => {
        const result = await execute();
        // Still pending while the lists refresh, so a second run cannot start mid-way.
        await invalidateReads();
        return result;
      },
      {
        // A partial failure keeps the window, so only a clean run shows the success alert.
        successMessage: (result) =>
          result.failedCount ? "" : resultMessage(result),
        errorMessage: t("telegram.posts.support.rescheduleError"),
      },
    );
    if (outcome.status === "error") {
      setErrorText(
        outcome.error instanceof Error
          ? outcome.error.message
          : t("telegram.posts.support.rescheduleError"),
      );
      return;
    }
    if (outcome.status !== "success") return;
    if (outcome.value.failedCount) {
      pushToast(resultMessage(outcome.value), "error");
      return;
    }
    setOpen(false);
    setProgress([]);
    setProgressCurrent(0);
    setProgressTotal(0);
  };

  return (
    <>
      <Button
        type="button"
        variant="secondary"
        className="min-h-[42px] max-w-full"
        onClick={() => setOpen(true)}
        disabled={pending}
      >
        <CalendarClock size={17} />
        <span className="min-w-0 whitespace-normal">{t("telegram.posts.support.rescheduleAll")}</span>
      </Button>
      <Modal
        open={open}
        onClose={close}
        title={t("telegram.posts.support.rescheduleAll")}
        size="sm"
        loading={pending}
        footer={
          <div className="flex justify-end">
            <Button
              type="button"
              loading={pending}
              disabled={pending}
              className="w-full sm:w-auto"
              onClick={start}
            >
              <RotateCw size={16} />
              <span className="min-w-0 whitespace-normal">
                {t("telegram.posts.support.rescheduleAll")}
              </span>
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          <p className="text-sm text-neutral-300">
            {t("telegram.posts.support.rescheduleConfirm", {
              channel: channelTitle,
            })}
          </p>
          {errorText ? (
            <p className="text-sm text-rose-300">{errorText}</p>
          ) : null}
          {progress.length > 0 || pending ? (
            <section
              className="max-h-72 space-y-2 overflow-y-auto rounded-lg border border-neutral-700 bg-neutral-950/60 p-3"
              aria-live="polite"
            >
              <p className="text-sm font-medium text-neutral-200">
                {t("telegram.posts.support.rescheduleProgress", {
                  completed: progressCurrent,
                  total: progressTotal,
                })}
              </p>
              {pending && lastHeartbeatAt ? (
                <p className="text-xs text-neutral-400" aria-live="polite">
                  {t("telegram.posts.support.telegramConnectionActive")}
                </p>
              ) : null}
              <div
                className="h-1.5 overflow-hidden rounded-full bg-neutral-800"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={progressTotal}
                aria-valuenow={progressCurrent}
                aria-label={t("telegram.posts.support.rescheduleProgress", {
                  completed: progressCurrent,
                  total: progressTotal,
                })}
              >
                <div
                  className={`h-full rounded-full bg-blue-500 transition-[width] duration-300 ${progressTotal === 0 || progressCurrent === 0 ? "w-1/4 animate-pulse" : ""}`}
                  style={
                    progressTotal > 0 && progressCurrent > 0
                      ? {
                          width: `${Math.min(100, (progressCurrent / progressTotal) * 100)}%`,
                        }
                      : undefined
                  }
                />
              </div>
              {progress.map((item, index) => (
                <div
                  key={item.postId ?? `progress-${index}`}
                  className="flex items-start gap-2 border-t border-neutral-800 pt-2 text-sm"
                >
                  {item.stage === "FAILED" ? (
                    <CircleAlert
                      size={16}
                      className="mt-0.5 shrink-0 text-rose-300"
                    />
                  ) : [
                      "RESCHEDULED",
                      "DRAFTED",
                      "ALREADY_PUBLISHED",
                      "LOCAL_SCHEDULE_PRESERVED",
                      "NATIVE_SCHEDULE_PRESERVED",
                    ].includes(item.stage) ? (
                    <Check
                      size={16}
                      className="mt-0.5 shrink-0 text-emerald-300"
                    />
                  ) : (
                    <RotateCw
                      size={15}
                      className="mt-0.5 shrink-0 animate-spin text-blue-300"
                    />
                  )}
                  <div className="min-w-0">
                    <p className="truncate text-neutral-100">
                      {item.title ||
                        item.postId ||
                        t("telegram.posts.support.reconcilingTelegram")}
                    </p>
                    <p
                      className={
                        item.stage === "FAILED"
                          ? "text-rose-300"
                          : "text-neutral-400"
                      }
                    >
                      {progressStageLabel(item.stage, t)}
                      {item.scheduledAt
                        ? ` · ${new Date(item.scheduledAt).toLocaleString()}`
                        : ""}
                      {item.message ? ` · ${item.message}` : ""}
                    </p>
                  </div>
                </div>
              ))}
            </section>
          ) : null}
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
