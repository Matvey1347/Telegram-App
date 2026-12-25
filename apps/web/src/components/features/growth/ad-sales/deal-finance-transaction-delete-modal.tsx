"use client";

import { useState } from "react";
import { Button, Modal } from "@/components/ui/primitives";
import { useModalAction } from "@/hooks/use-modal-action";
import { useUiText } from "@/i18n/ui-text";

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
  const tx = useUiText();
  const [clearDealAmount, setClearDealAmount] = useState(false);
  const action = useModalAction();
  const saving = action.pending;
  const confirmDelete = async () => {
    const result = await action.run(() => onConfirm(clearDealAmount), {
      successMessage: tx("Finance transaction deleted."),
    });
    if (result.status === "success") onClose();
  };
  return (
    <Modal
      open
      loading={saving}
      onClose={onClose}
      title={tx("Delete finance transaction")}
      footer={
        <div className="flex justify-end">
          <Button
            type="button"
            variant="danger"
            loading={saving}
            onClick={() => void confirmDelete()}
          >
            {tx("Delete")}
          </Button>
        </div>
      }
    >
      <p className="text-sm text-neutral-300">
        {tx("The linked Finance transaction and payment record will be deleted.")}
      </p>
      <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-xl border border-neutral-800 bg-neutral-950 p-3.5">
        <input
          type="checkbox"
          aria-label={tx("Also clear the deal value")}
          checked={clearDealAmount}
          onChange={(event) => setClearDealAmount(event.target.checked)}
          className="mt-0.5 h-4 w-4 accent-blue-500"
        />
        <span>
          <span className="block text-sm font-medium text-white">
            {tx("Also clear the deal value")}
          </span>
          <span className="mt-0.5 block text-xs leading-5 text-neutral-400">
            {tx("Sets all placement prices to zero. Current deal value:")}{" "}{dealAmount}{" "}
            {currency}.
          </span>
        </span>
      </label>
    </Modal>
  );
}
