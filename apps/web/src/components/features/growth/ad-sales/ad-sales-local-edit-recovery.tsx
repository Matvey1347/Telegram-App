"use client";
import { useState } from "react";
import { Button, Modal } from "@/components/ui/primitives";
import type { useAdSalesLocalEdit } from "./use-ad-sales-local-edit";

export function AdSalesLocalEditRecovery({
  command,
  onClose,
}: {
  command: ReturnType<typeof useAdSalesLocalEdit>;
  onClose: () => void;
}) {
  const [error, setError] = useState("");
  const { pending, state, running, storageUnavailable } = command;
  const finish = () => {
    try {
      command.finish();
    } catch {
      setError("Could not clear the pending command. Check the receipt again.");
    }
  };
  return (
    <Modal open onClose={onClose} title="Deal description and notes" size="md">
      <div className="space-y-3">
        {storageUnavailable ? (
          <p role="alert">
            Pending command storage cannot be read. Editing is unavailable until storage is
            restored.
          </p>
        ) : (
          <>
            {pending && (
              <p className="text-sm text-neutral-400">
                Requested: {pending.metadata ? "Deal description" : "No deal description changes"} ·{" "}
                {pending.paymentNotes.length} payment notes. Amounts and publication schedules are
                unchanged.
              </p>
            )}
            <div role="status" className="space-y-1 text-sm">
              {state.kind === "checking" && "Checking the exact deal note receipt…"}
              {state.kind === "unknown" &&
                "The deal note edit outcome is unverified. Check the receipt before making more changes."}
              {state.kind === "missing" &&
                "No receipt was found and saved versions are unchanged. Retry the same edit or check again."}
              {state.kind === "disabled" &&
                "New local edits are currently disabled. You can still check the exact receipt."}
              {state.kind === "obsolete" &&
                "The saved versions changed and no receipt was found. The old edit cannot be applied to the newer deal."}
              {state.kind === "accepted" && (
                <>
                  <p>The deal description and notes edit was accepted.</p>
                  <p className="break-all text-neutral-400">Receipt: {state.receipt.id}</p>
                  <p>
                    {state.refreshed
                      ? "The latest deal is loaded."
                      : "The latest deal could not be loaded. Refresh before editing again."}
                  </p>
                </>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {state.kind !== "obsolete" && !(state.kind === "accepted" && state.refreshed) && (
                <Button variant="secondary" disabled={running} onClick={command.refresh}>
                  {state.kind === "accepted" ? "Refresh latest deal" : "Check receipt"}
                </Button>
              )}
              {(state.kind === "missing" || state.kind === "disabled") && (
                <Button disabled={running} onClick={command.retry}>
                  Retry same edit
                </Button>
              )}
              {state.kind === "obsolete" && (
                <Button variant="secondary" disabled={running} onClick={finish}>
                  Dismiss obsolete edit and reload deal
                </Button>
              )}
              {state.kind === "accepted" && state.refreshed && (
                <Button disabled={running} onClick={finish}>
                  Acknowledge notes and return to deal
                </Button>
              )}
            </div>
          </>
        )}
        {error && (
          <p role="alert" className="text-sm text-rose-300">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}
