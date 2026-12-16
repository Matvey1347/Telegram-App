"use client";

import { useState } from "react";
import { Button, Input, Modal } from "@/components/ui/primitives";

const confirmation = "finance transaction";

export function DealFinanceTransactionDeleteModal({
  dealAmount,
  currency,
  onClose,
  onConfirm,
}: {
  dealAmount: string;
  currency: string;
  onClose: () => void;
  onConfirm: (clearDealAmount: boolean) => Promise<void>;
}) {
  const [value, setValue] = useState("");
  const [clearDealAmount, setClearDealAmount] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  return (
    <Modal
      open
      loading={saving}
      onClose={onClose}
      title="Delete finance transaction"
      footer={
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="danger"
            loading={saving}
            disabled={value !== confirmation}
            onClick={async () => {
              setSaving(true);
              setError("");
              try {
                await onConfirm(clearDealAmount);
                onClose();
              } catch (cause) {
                setError(
                  cause instanceof Error
                    ? cause.message
                    : "Could not delete the finance transaction.",
                );
              } finally {
                setSaving(false);
              }
            }}
          >
            Delete transaction
          </Button>
        </div>
      }
    >
      <p className="text-sm text-neutral-300">
        The linked Finance transaction and payment record will be deleted.
      </p>
      <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-xl border border-neutral-800 bg-neutral-950 p-3.5">
        <input
          type="checkbox"
          aria-label="Also clear the deal value"
          checked={clearDealAmount}
          onChange={(event) => setClearDealAmount(event.target.checked)}
          className="mt-0.5 h-4 w-4 accent-blue-500"
        />
        <span>
          <span className="block text-sm font-medium text-white">
            Also clear the deal value
          </span>
          <span className="mt-0.5 block text-xs leading-5 text-neutral-400">
            Sets all placement prices to zero. Current deal value: {dealAmount}{" "}
            {currency}.
          </span>
        </span>
      </label>
      <p className="mb-2 mt-4 text-sm text-neutral-300">
        Type {confirmation} to confirm deletion.
      </p>
      <Input
        value={value}
        onChange={(event) => setValue(event.target.value)}
        placeholder={confirmation}
      />
      {error ? (
        <p role="alert" className="mt-3 text-sm text-rose-300">
          {error}
        </p>
      ) : null}
    </Modal>
  );
}
