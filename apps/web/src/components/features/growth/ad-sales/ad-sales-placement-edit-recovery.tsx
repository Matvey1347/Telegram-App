"use client";

import { useState } from "react";
import { Button, Modal } from "@/components/ui/primitives";
import type { useAdSalesPlacementEditCommand } from "./use-ad-sales-placement-edit-command";

export function AdSalesPlacementEditRecovery({
  command, onClose,
}: {
  command: ReturnType<typeof useAdSalesPlacementEditCommand>;
  onClose: () => void;
}) {
  const [error, setError] = useState("");
  const { pending, verification, storageUnavailable } = command;
  const finish = () => {
    try { command.finish(); }
    catch { setError("Could not clear the pending command. Check the receipt again."); }
  };
  return (
    <Modal open onClose={onClose} title={pending?.payload.edit.scheduledAt ? "Placement schedule edit" : "Placement price edit"} size="md">
      <div className="space-y-3">
        {storageUnavailable ? (
          <p role="alert">Pending command storage cannot be read. Editing is unavailable until storage is restored.</p>
        ) : (
          <>
            {pending && <p className="text-sm text-slate-400">{pending.payload.edit.scheduledAt ? `Requested publication time: ${pending.payload.edit.scheduledAt}` : `Requested price: ${pending.payload.edit.agreedPrice}`}</p>}
            <div role="status" className="text-sm">
              {verification.kind === "checking" && "Checking the exact placement edit receipt…"}
              {verification.kind === "unknown" && "The edit outcome is unverified. Check the receipt before making more changes."}
              {verification.kind === "missing" && "No receipt was found. You may retry the exact same edit or check again."}
              {verification.kind === "obsolete" && "The placement version changed and no receipt was found. The old edit cannot be applied to the newer version."}
              {verification.kind === "accepted" && (
                <>
                  <p>{pending?.payload.edit.scheduledAt ? "The publication schedule was accepted." : "The price edit was accepted."}</p>
                  <p className="break-all text-slate-400">Receipt: {verification.receipt.id}</p>
                  <p>{verification.refreshed ? "The latest deal is loaded." : "The latest deal could not be loaded. Refresh before editing again."}</p>
                </>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {verification.kind !== "checking" && !(verification.kind === "accepted" && verification.refreshed) && (
                <Button variant="secondary" onClick={() => void command.check()}>{verification.kind === "accepted" ? "Refresh latest deal" : "Check receipt"}</Button>
              )}
              {verification.kind === "missing" && (
                <Button onClick={command.retry}>Retry same edit</Button>
              )}
              {verification.kind === "obsolete" && (
                <Button variant="secondary" onClick={finish}>Dismiss obsolete edit and reload deal</Button>
              )}
              {verification.kind === "accepted" && verification.refreshed && (
                <Button onClick={finish}>Return to deal</Button>
              )}
            </div>
          </>
        )}
        {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
      </div>
    </Modal>
  );
}
