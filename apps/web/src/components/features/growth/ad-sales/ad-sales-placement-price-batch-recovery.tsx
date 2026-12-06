"use client";

import { useState } from "react";
import type { TelegramAdSalePriceBatchOperation } from "@telegram-system/shared";
import { Button, Modal } from "@/components/ui/primitives";
import type { TelegramChannel } from "@/lib/api";
import { priceBatchIsTerminal } from "./ad-sales-placement-price-batch-result";
import type { useAdSalesPlacementPriceBatch } from "./use-ad-sales-placement-price-batch";

const messages = {
  PENDING: "Price changes queued.",
  RUNNING: "Applying price changes…",
  SUCCESS: "All requested prices were saved.",
  PARTIAL: "Some prices were saved; other items failed or were cancelled.",
  FAILED: "The batch failed without a successful price change.",
  CANCELLED: "The batch was cancelled without a successful price change.",
} satisfies Record<TelegramAdSalePriceBatchOperation["status"], string>;
const itemStyle = {
  PENDING: "text-neutral-400",
  RUNNING: "text-blue-300",
  SUCCESS: "text-emerald-300",
  FAILED: "text-rose-300",
  CANCELLED: "text-neutral-400",
};

export function AdSalesPlacementPriceBatchRecovery({
  command,
  channels,
  onClose,
}: {
  command: ReturnType<typeof useAdSalesPlacementPriceBatch>;
  channels: TelegramChannel[];
  onClose: () => void;
}) {
  const [error, setError] = useState("");
  const { pending, state, running, storageUnavailable } = command;
  const receipt = state.kind === "operation" ? state.receipt : undefined;
  const terminal = receipt ? priceBatchIsTerminal(receipt) : false;
  const refreshed = state.kind === "operation" && state.refreshed;
  const channelNames = new Map(
    channels.map((channel) => [channel.id, channel.title]),
  );
  const finish = () => {
    try {
      command.finish();
    } catch {
      setError("Could not clear the pending command. Check the receipt again.");
    }
  };
  return (
    <Modal open onClose={onClose} title="Placement price batch" size="xl">
      <div className="space-y-4">
        {storageUnavailable ? (
          <p role="alert" className="text-sm text-rose-300">
            Pending command storage cannot be read. Editing is unavailable until
            storage is restored.
          </p>
        ) : (
          <>
            {pending ? (
              <p className="text-sm text-neutral-400">
                Requested price changes: {pending.placements.length}. Telegram
                publication schedules are unchanged.
              </p>
            ) : null}
            <div role="status" className="space-y-1 text-sm">
              {state.kind === "checking" &&
                "Checking the exact price batch receipt…"}
              {state.kind === "unknown" &&
                "The price batch outcome is unverified. Check the exact receipt before making more changes."}
              {state.kind === "missing" &&
                "No receipt was found and the saved versions are unchanged. You may retry the exact same batch or check again."}
              {state.kind === "obsolete" &&
                "The saved deal advanced and no receipt was found. The old batch cannot be applied to its newer version."}
              {state.kind === "disabled" &&
                "New price batches are currently disabled. You can still check the exact receipt."}
              {receipt ? (
                <>
                  <p>{messages[receipt.status]}</p>
                  <p className="break-all text-neutral-400">
                    Receipt {receipt.id}
                  </p>
                  <p className="font-medium tabular-nums">
                    {receipt.completed} of {receipt.total} items finished
                  </p>
                  <progress
                    className="h-2 w-full accent-blue-500"
                    aria-label="Price batch progress"
                    max={receipt.total}
                    value={receipt.completed}
                  />
                  {state.kind === "operation" && state.issue === "read" ? (
                    <p>
                      Could not refresh the operation. The last confirmed
                      results are shown.
                    </p>
                  ) : null}
                  {state.kind === "operation" && state.issue === "cancel" ? (
                    <p>
                      Cancellation is unconfirmed. Check the saved operation
                      before trying again.
                    </p>
                  ) : null}
                  {terminal ? (
                    <p>
                      {refreshed
                        ? "The latest deal is loaded."
                        : "Refresh the latest deal before editing again."}
                    </p>
                  ) : null}
                </>
              ) : null}
            </div>
            {receipt ? (
              <ul className="divide-y divide-neutral-800 rounded-lg border border-neutral-800">
                {receipt.items.map((item) => (
                  <li
                    key={item.placementId}
                    className="grid min-w-0 gap-1 p-3 text-sm sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center"
                  >
                    <div className="min-w-0">
                      <p className="break-words font-medium">
                        {channelNames.get(item.channelId) ?? item.channelId}
                      </p>
                      <p className="text-xs text-neutral-400">
                        Requested price: {item.agreedPrice}
                      </p>
                      {item.errorCode ? (
                        <p className="break-words text-xs text-rose-300">
                          {item.errorCode}
                        </p>
                      ) : null}
                    </div>
                    <span className={`font-medium ${itemStyle[item.status]}`}>
                      {item.status}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
            <div className="flex flex-wrap gap-2">
              {state.kind !== "obsolete" && !(terminal && refreshed) && (
                <Button
                  type="button"
                  variant="secondary"
                  disabled={running}
                  onClick={command.refresh}
                >
                  {terminal ? "Refresh latest deal" : "Refresh operation"}
                </Button>
              )}
              {command.canRetry && (
                <Button
                  type="button"
                  disabled={running}
                  onClick={command.retry}
                >
                  Retry same batch
                </Button>
              )}
              {receipt?.canCancel && !terminal && (
                <Button
                  type="button"
                  variant="danger"
                  disabled={running}
                  onClick={command.cancel}
                >
                  Cancel remaining price changes
                </Button>
              )}
              {state.kind === "obsolete" && (
                <Button
                  type="button"
                  variant="secondary"
                  disabled={running}
                  onClick={finish}
                >
                  Dismiss obsolete batch and reload deal
                </Button>
              )}
              {terminal && refreshed && (
                <Button type="button" disabled={running} onClick={finish}>
                  Acknowledge results and return to deal
                </Button>
              )}
            </div>
            {receipt?.canCancel && !terminal ? (
              <p className="text-xs text-neutral-400">
                Cancelling stops the remaining work; any price already saved is
                retained.
              </p>
            ) : null}
          </>
        )}
        {error ? (
          <p role="alert" className="text-sm text-rose-300">
            {error}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
