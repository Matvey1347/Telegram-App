"use client";

import { Button, Modal } from "@/components/ui/primitives";
import { formatDateTime } from "@/lib/date-format";
import type { useAdSalesNativeReschedule } from "./use-ad-sales-native-reschedule";

const labels = { PENDING:"Waiting to reschedule", RUNNING:"Rescheduling publication", SUCCESS:"Publication schedule confirmed", FAILED:"Reschedule failed", UNKNOWN:"Reconciliation required", CANCELLED:"Reschedule cancelled" } as const;
export function AdSalesNativeRescheduleRecovery({job,timezone,onClose,onReturn,onRetry}:{job:ReturnType<typeof useAdSalesNativeReschedule>;timezone:string;onClose:()=>void;onReturn:()=>void;onRetry?:()=>void}) {
  const receipt=job.operation;
  return <Modal open title="Placement schedule edit" size="md" onClose={onClose}>
    <div className="space-y-3 text-sm">
      {receipt && <div role="status" className="space-y-2"><p>{labels[receipt.status]}</p><p>{formatDateTime(receipt.originalScheduledAt,"en",timezone)} → {formatDateTime(receipt.scheduledAt,"en",timezone)}</p>{receipt.status==="SUCCESS" && <p>Confirmed Telegram messages: {receipt.resultMessageIds.join(", ")}</p>}</div>}
      {!receipt && job.loading && <p role="status">Checking saved reschedules…</p>}
      {(job.readError||job.actionError||job.projectionPending||receipt?.status==="UNKNOWN") && <p role="alert">Check the saved operation before making another publication change.</p>}
      <div className="flex flex-wrap gap-2 justify-end">
        <Button variant="secondary" disabled={job.checking||job.refreshingHistory} onClick={job.refresh}>Check receipt</Button>
        {onRetry && job.actionError && !job.anyActive && !job.busy && <Button variant="secondary" onClick={onRetry}>Retry the same schedule</Button>}
        {receipt?.canCancel && <Button variant="secondary" disabled={job.busy} onClick={()=>job.cancel(receipt.id)}>Cancel reschedule</Button>}
        {!job.blocked && !job.busy && <Button onClick={onReturn}>Return to deal</Button>}
      </div>
    </div>
  </Modal>;
}
