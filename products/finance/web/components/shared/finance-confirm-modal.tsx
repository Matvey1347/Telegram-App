"use client";

import { useState } from "react";
import { Button, Modal } from "@consumer-finance/web/components/ui";
import { type FinanceLocale } from "@consumer-finance/web/components/i18n/core";
import { useOptionalFinanceFeedback } from "@consumer-finance/web/components/ui/finance-feedback";
import { financeConfirmCopy } from "@consumer-finance/web/components/i18n/confirm";

export function FinanceConfirmModal({
  open,
  locale,
  entityName,
  actionLabel,
  description,
  onClose,
  onConfirm,
}: {
  open: boolean;
  locale: FinanceLocale;
  entityName: string;
  actionLabel: string;
  description: string;
  onClose: () => void;
  onConfirm: () => void | Promise<unknown>;
}) {
  const t = financeConfirmCopy(locale);
  const [pending, setPending] = useState(false);
  const feedback = useOptionalFinanceFeedback();
  const close = onClose;
  const submit = async () => {
    setPending(true);
    try {
      await onConfirm();
      close();
      feedback?.pushToast(t.confirmDone, "success");
    } catch {
      feedback?.pushToast(t.confirmError, "error");
    } finally {
      setPending(false);
    }
  };
  return (
    <Modal
      open={open}
      onClose={close}
      loading={pending}
      title={t.confirmAction}
      closeLabel={t.close}
      footer={
        <div className="flex items-end justify-end gap-2">
          <Button variant="cancel" onClick={close}>
            {t.cancel}
          </Button>
          <Button
            variant="danger"
            loading={pending}
            onClick={() => void submit()}
          >
            {pending ? t.confirming : actionLabel}
          </Button>
        </div>
      }
    >
      <p className="mb-2 text-sm text-neutral-300">
        <span className="font-semibold text-white">{entityName}</span>
      </p>
      <p className="text-sm text-amber-300">{description}</p>
    </Modal>
  );
}
