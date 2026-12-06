"use client";

import { useState } from "react";
import { Button, Modal } from "@/components/ui/primitives";
import type { TelegramAdSalePlacementDraftScheduleOperation } from "@telegram-system/shared";
import type { useAdSalesPlacementDraftSchedule } from "./use-ad-sales-placement-draft-schedule";

const operationMessage: Record<
  TelegramAdSalePlacementDraftScheduleOperation["status"],
  string
> = {
  DRAFT: "Creating the advertising post draft.",
  SCHEDULE: "Scheduling the post for the booked time.",
  VERIFY:
    "Telegram scheduling needs verification before the operation can complete.",
  FAILED:
    "The draft and schedule operation failed. Review the current placement before retrying.",
  SCHEDULED: "Scheduling was confirmed for the booked time.",
};

export function AdSalesPlacementDraftScheduleRecovery({
  command,
  onClose,
}: {
  command: ReturnType<typeof useAdSalesPlacementDraftSchedule>;
  onClose: () => void;
}) {
  const [error, setError] = useState("");
  const { pending, state, running, storageUnavailable } = command;
  const finish = () => {
    try {
      command.finish();
    } catch {
      setError(
        "The pending command could not be cleared. Refresh the operation.",
      );
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="Draft and schedule placement"
      size="md"
    >
      <div className="space-y-3">
        {storageUnavailable ? (
          <p role="alert">
            Pending command storage cannot be read. Restore it to resume
            editing.
          </p>
        ) : (
          <>
            <div
              role="status"
              className="space-y-2 text-sm"
              aria-busy={running}
            >
              {state.kind === "checking" &&
                "Checking the draft and schedule operation…"}
              {state.kind === "unknown" &&
                "The operation outcome is unverified. Refresh before making more changes."}
              {state.kind === "missing" &&
                "The server has no receipt. You can refresh or retry the same command."}
              {state.kind === "obsolete" &&
                "The placement version advanced and the server has no receipt for the old command."}
              {state.kind === "disabled" &&
                "New draft and schedule operations are currently disabled. You can still refresh the receipt."}
              {state.kind === "operation" && (
                <>
                  <p>{operationMessage[state.receipt.status]}</p>
                  <p className="break-all text-slate-400">
                    Receipt {state.receipt.id}
                  </p>
                  {state.issue === "read" && (
                    <p>
                      Could not refresh the operation. The last confirmed status
                      is shown.
                    </p>
                  )}
                  {state.issue === "check" && (
                    <p>
                      Verification could not be completed. You can check again.
                    </p>
                  )}
                  {state.issue === "refresh" && (
                    <p>
                      Could not load the latest deal. Refresh before editing
                      again.
                    </p>
                  )}
                </>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {pending &&
                state.kind !== "obsolete" &&
                !(state.kind === "operation" && state.refreshed) && (
                  <Button
                    variant="secondary"
                    disabled={running}
                    onClick={command.refresh}
                  >
                    Refresh operation
                  </Button>
                )}
              {command.canRetry && (
                <Button disabled={running} onClick={command.retry}>
                  Retry same command
                </Button>
              )}
              {state.kind === "operation" &&
                state.receipt.status === "VERIFY" && (
                  <Button disabled={running} onClick={command.check}>
                    Check scheduling
                  </Button>
                )}
              {state.kind === "obsolete" && (
                <Button variant="secondary" disabled={running} onClick={finish}>
                  Dismiss obsolete command
                </Button>
              )}
              {state.kind === "operation" && state.refreshed && (
                <Button disabled={running} onClick={finish}>
                  Return to deal
                </Button>
              )}
            </div>
          </>
        )}
        {error && (
          <p role="alert" className="text-sm text-red-300">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}
