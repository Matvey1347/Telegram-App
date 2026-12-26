"use client";

import { moneyLabel } from "@/lib/features/finance/currency-label";
import { useState } from "react";
import { Button, Modal } from "@/components/ui/primitives";
import { Button as ButtonV2, Modal as ModalV2 } from "@/components/ui/v2/primitives";
import { StepHint, StepSwitch } from "@/components/ui/v2/step-parts";
import { useIsV2 } from "@/components/layout/v2/section-tabs";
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
  const v2 = useIsV2();
  const [clearDealAmount, setClearDealAmount] = useState(false);
  const action = useModalAction();
  const saving = action.pending;
  const confirmDelete = async () => {
    const result = await action.run(() => onConfirm(clearDealAmount), {
      successMessage: t("dealCard.finance.deleted"),
    });
    if (result.status === "success") onClose();
  };
  // The v2 window sits on top of the deal card and takes Escape for itself: the card stays open.
  if (v2) return (
    <ModalV2 open loading={saving} onClose={onClose} closeLabel={t("dealCard.back")} title={t("dealCard.finance.deleteTitle")}
      footer={<ButtonV2 variant="danger" className="w-full" loading={saving} onClick={() => void confirmDelete()}>
        {t("dealCard.finance.delete")}</ButtonV2>}>
      <StepHint>{t("dealCard.finance.deleteText")}</StepHint>
      <StepSwitch label={t("dealCard.finance.clearValue")} checked={clearDealAmount} onChange={setClearDealAmount}
        caption={t("dealCard.finance.clearValueHint", { amount: moneyLabel(dealAmount, currency) })} />
    </ModalV2>
  );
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
            {t("dealCard.finance.clearValueHint", { amount: moneyLabel(dealAmount, currency) })}
          </span>
        </span>
      </label>
    </Modal>
  );
}
