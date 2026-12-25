"use client";

import { useState } from "react";
import { Button, Modal } from "@/components/ui/primitives";
import { useModalAction } from "@/hooks/use-modal-action";
import { useDealText } from "../use-deal-text";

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
  const { t } = useDealText();
  const [clearDealAmount, setClearDealAmount] = useState(false);
  const action = useModalAction();
  const saving = action.pending;
  const confirmDelete = async () => {
    const result = await action.run(() => onConfirm(clearDealAmount), {
      successMessage: t("dealCard.finance.deleted"),
    });
    if (result.status === "success") onClose();
  };
  return (
    <Modal
      open
      loading={saving}
      onClose={onClose}
      title={t("dealCard.finance.deleteTitle")}
      footer={
        <div className="flex justify-end">
          <Button
            type="button"
            variant="danger"
            loading={saving}
            onClick={() => void confirmDelete()}
          >
            {t("dealCard.finance.deleteAction")}
          </Button>
        </div>
      }
    >
      <p className="text-sm text-neutral-300">
        {t("dealCard.finance.deleteText")}
      </p>
      <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-xl border border-neutral-800 bg-neutral-950 p-3.5">
        <input
          type="checkbox"
          aria-label={t("dealCard.finance.clearValue")}
          checked={clearDealAmount}
          onChange={(event) => setClearDealAmount(event.target.checked)}
          className="mt-0.5 h-4 w-4 accent-blue-500"
        />
        <span>
          <span className="block text-sm font-medium text-white">
            {t("dealCard.finance.clearValue")}
          </span>
          <span className="mt-0.5 block text-xs leading-5 text-neutral-400">
            {t("dealCard.finance.clearValueHint", { amount: `${dealAmount} ${currency}` })}
          </span>
        </span>
      </label>
    </Modal>
  );
}
