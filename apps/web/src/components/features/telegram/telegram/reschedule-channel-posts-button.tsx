"use client";

import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CalendarClock, CircleAlert, RotateCw } from "lucide-react";
import {
  TELEGRAM_POSTS_ERROR_KEYS,
  type WorkspaceJob,
  type WorkspaceJobStepFailure,
} from "@telegram-system/shared";
import { Button, Modal } from "@/components/ui/primitives";
import { admitAnew, useJobAdmission } from "@/hooks/use-job-admission";
import type { TranslationKey } from "@/i18n/catalog";
import { safeApiErrorMessage } from "@/i18n/error-localization";
import { telegramChannelsApi } from "@/lib/api";
import { workspaceJobEnd } from "@/lib/workspace-job-end";
import { useI18n } from "@/providers/i18n-provider";
import { useWorkspaceJobs } from "@/providers/workspace-jobs-provider";

/**
 * Hands the check of the channel's schedule to a server job. The window may be
 * closed at once: the shared job layer shows the progress and the outcome.
 * Left open, it lists every post that needs attention.
 */
export function RescheduleChannelPostsButton({
  channelId,
  channelTitle,
}: {
  channelId: string;
  channelTitle: string;
}) {
  const { locale, t } = useI18n();
  const client = useQueryClient();
  const admit = useJobAdmission();
  const { retry } = useWorkspaceJobs();
  const [open, setOpen] = useState(false);
  const [stage, setStage] = useState<"idle" | "asking" | "running">("idle");
  const [errorText, setErrorText] = useState("");
  const [ended, setEnded] = useState<WorkspaceJob | null>(null);
  const left = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    left.current = controller;
    return () => controller.abort();
  }, []);

  const start = async () => {
    const signal = left.current?.signal;
    setErrorText("");
    setStage("asking");
    try {
      // The same job again takes only the posts that are left. With none left
      // that could end differently, the channel is checked anew.
      const job = ended?.canRetry && ended.failures.some((f) => f.retryable)
        ? await retry(ended.id)
        : await admit(
            channelId,
            admitAnew((key) =>
              telegramChannelsApi.rescheduleChannelPostsJob(channelId, key),
            ),
          );
      setEnded(null);
      setStage("running");
      const end = await workspaceJobEnd(client, job, signal);
      if (signal?.aborted) return;
      setEnded(end);
      if (!end?.failures.length) setOpen(false);
    } catch (error) {
      if (signal?.aborted) return;
      setEnded(null);
      setErrorText(
        safeApiErrorMessage(
          (error as Error).cause ?? error,
          locale,
          t,
          t("telegram.posts.support.rescheduleError"),
        ),
      );
    }
    setStage("idle");
  };

  const reason = ({ error }: WorkspaceJobStepFailure) => {
    const key = TELEGRAM_POSTS_ERROR_KEYS[
      error.code as keyof typeof TELEGRAM_POSTS_ERROR_KEYS
    ] as TranslationKey | undefined;
    return key ? t(key, error.params) : error.message;
  };

  return (
    <>
      <Button
        type="button"
        variant="secondary"
        className="h-[42px] shrink-0"
        data-reschedule-trigger
        onClick={() => {
          // Posts may have been planned since: this is a new check.
          setEnded(null);
          setErrorText("");
          setOpen(true);
        }}
        disabled={stage !== "idle"}
      >
        <CalendarClock size={17} /> {t("telegram.posts.support.rescheduleAll")}
      </Button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={t("telegram.posts.support.rescheduleAll")}
        size="sm"
        loading={stage === "asking"}
        footer={
          <div className="flex justify-end">
            <Button
              type="button"
              loading={stage !== "idle"}
              disabled={stage !== "idle"}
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
          {stage === "running" ? (
            <p className="text-sm text-neutral-400" role="status">
              {t("telegram.posts.support.rescheduleAccepted")}
            </p>
          ) : null}
          {errorText ? (
            <p className="text-sm text-rose-300" role="alert">
              {errorText}
            </p>
          ) : null}
          {ended?.failures.length ? (
            <ul className="max-h-72 space-y-2 overflow-y-auto rounded-lg border border-neutral-700 bg-neutral-950/60 p-3">
              {ended.failures.map((failure) => (
                <li
                  key={failure.stepKey}
                  className="flex items-start gap-2 text-sm"
                >
                  <CircleAlert
                    size={16}
                    className="mt-0.5 shrink-0 text-rose-300"
                  />
                  <div className="min-w-0">
                    <p className="truncate text-neutral-100">
                      {failure.title || failure.stepKey}
                    </p>
                    <p className="text-rose-300">{reason(failure)}</p>
                  </div>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </Modal>
    </>
  );
}
