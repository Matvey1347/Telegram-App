"use client";

import { Button, Modal } from "@/components/ui/primitives";
import { formatDateTime } from "@/lib/date-format";
import type { useCrossPromotionLocalReschedule } from "./use-cross-promotion-local-reschedule";

export function CrossPromotionLocalRescheduleRecovery({
  job,
  timezone,
  onClose,
}: {
  job: ReturnType<typeof useCrossPromotionLocalReschedule>;
  timezone: string;
  onClose: () => void;
}) {
  return (
    <Modal open title="Promotion schedule" size="md" onClose={onClose}>
      <div className="space-y-3 text-sm">
        {job.operation ? (
          <div role="status" className="space-y-2">
            <p>
              {job.verified
                ? "Promotion schedule confirmed"
                : "Checking saved publication schedules…"}
            </p>
            {job.operation.results.map((result) => (
              <p key={result.postId}>
                {formatDateTime(result.originalScheduledAt, "en", timezone)} →{" "}
                {formatDateTime(result.scheduledAt, "en", timezone)}
              </p>
            ))}
          </div>
        ) : (
          <p role="status">Checking saved reschedule…</p>
        )}
        {(job.actionError || job.readError) && (
          <p role="alert">
            Check the saved operation before making another schedule change.
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            variant="secondary"
            disabled={job.checking || job.refreshingHistory || job.busy}
            onClick={job.refresh}
          >
            Check receipt
          </Button>
          {job.pendingInput && job.actionError && !job.busy && (
            <Button variant="secondary" onClick={job.retry}>
              Retry the same schedule
            </Button>
          )}
          {job.verified && !job.actionError && !job.busy && (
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
