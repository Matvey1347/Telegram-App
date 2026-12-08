"use client";

import { Button, Modal } from "@/components/ui/primitives";
import { formatDateTime } from "@/lib/date-format";
import type { useCrossPromotionNativeReschedule } from "./use-cross-promotion-native-reschedule";

export function CrossPromotionNativeRescheduleRecovery({
  job,
  timezone,
  onClose,
}: {
  job: ReturnType<typeof useCrossPromotionNativeReschedule>;
  timezone: string;
  onClose: () => void;
}) {
  const receipt = job.operation;
  return (
    <Modal open title="Promotion schedule" size="md" onClose={onClose}>
      <div className="space-y-3 text-sm">
        {receipt ? (
          <div role="status" className="space-y-2">
            <p>
              {receipt.status === "SUCCESS" && job.verified
                ? "Promotion schedule confirmed"
                : `${receipt.succeeded} of ${receipt.total} confirmed · ${receipt.status}`}
            </p>
            {receipt.localResults?.map((item) => (
              <div
                key={item.postId}
                className="rounded-lg border border-neutral-700 p-2"
              >
                <p>
                  {formatDateTime(item.originalScheduledAt, "en", timezone)} →{" "}
                  {formatDateTime(item.scheduledAt, "en", timezone)}
                </p>
                <p>Local schedule confirmed</p>
              </div>
            ))}
            {receipt.items?.map((item) => (
              <div
                key={item.id}
                className="rounded-lg border border-neutral-700 p-2"
              >
                <p>
                  {formatDateTime(item.originalScheduledAt, "en", timezone)} →{" "}
                  {formatDateTime(item.scheduledAt, "en", timezone)}
                </p>
                <p>
                  {item.status}
                  {item.resultMessageIds.length
                    ? ` · Telegram messages: ${item.resultMessageIds.join(", ")}`
                    : ""}
                  {item.publishedMessageIds?.length
                    ? ` · Published messages: ${item.publishedMessageIds.join(", ")}`
                    : ""}
                </p>
              </div>
            ))}
          </div>
        ) : (
          <p role="status">Checking saved reschedule…</p>
        )}
        {(job.readError ||
          job.actionError ||
          receipt?.status === "UNKNOWN") && (
          <p role="alert">
            Check the saved operation before making another schedule change.
          </p>
        )}
        <div className="flex flex-wrap gap-2 justify-end">
          <Button
            variant="secondary"
            disabled={job.checking || job.refreshingHistory || job.busy}
            onClick={job.refresh}
          >
            Check receipt
          </Button>
          {job.pendingInput && job.actionError && !job.busy && !job.active && (
            <Button variant="secondary" onClick={job.retry}>
              Retry the same schedule
            </Button>
          )}
          {receipt?.canCancel && (
            <Button
              variant="secondary"
              disabled={job.busy}
              onClick={() => job.cancel(receipt.id)}
            >
              Cancel remaining
            </Button>
          )}
          {job.verified &&
            receipt?.status !== "UNKNOWN" &&
            !job.actionError &&
            !job.busy && (
              <Button
                onClick={() => {
                  job.dismiss();
                  onClose();
                }}
              >
                Return to promotion
              </Button>
            )}
        </div>
      </div>
    </Modal>
  );
}
