"use client";

import { Button } from "@/components/ui/primitives";
import { formatDateTime } from "@/lib/date-format";
import { useI18n } from "@/providers/i18n-provider";
import type { useNativeReschedule } from "./use-native-reschedule";

export function NativeRescheduleStatus({
  job,
  timezone,
}: {
  job: ReturnType<typeof useNativeReschedule>;
  timezone: string;
}) {
  const { t, locale } = useI18n();
  const receipt = job.operation;
  if (!receipt && !job.loading && !job.readError && !job.actionError)
    return null;
  return (
    <section
      className="space-y-2 rounded-lg border border-neutral-700 p-3 text-sm"
      aria-live="polite"
    >
      {receipt ? (
        <>
          <p className="font-medium">
            {t(`telegram.posts.nativeReschedule.${receipt.status}`)}
          </p>
          <p className="text-neutral-400">
            {formatDateTime(receipt.originalScheduledAt, locale, timezone)} →{" "}
            {formatDateTime(receipt.scheduledAt, locale, timezone)}
          </p>
        </>
      ) : null}
      {job.loading && (
        <p className="text-neutral-400">
          {t("telegram.posts.nativeReschedule.loading")}
        </p>
      )}
      {(job.readError || job.actionError || job.projectionPending) && (
        <p role="alert" className="text-amber-300">
          {t("telegram.posts.nativeReschedule.checkRequired")}
        </p>
      )}
      {(job.active ||
        receipt?.status === "UNKNOWN" ||
        job.readError ||
        job.actionError ||
        job.projectionPending) && (
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="secondary"
            disabled={job.checking || job.refreshingHistory}
            onClick={job.refresh}
          >
            {t("telegram.posts.nativeReschedule.refresh")}
          </Button>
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
        </div>
      )}
    </section>
  );
}
