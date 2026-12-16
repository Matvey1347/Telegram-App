"use client";

import { useMutation } from "@tanstack/react-query";
import type {
  ConsumerFinanceRegularPayment,
  ConsumerFinanceRegularPaymentConfirmation,
} from "@telegram-system/shared";
import { Button, Modal } from "@consumer-finance/web/components/ui";
import type { FinanceLocale } from "@consumer-finance/web/components/i18n/core";
import { financeRegularPaymentsCopy } from "@consumer-finance/web/components/i18n/regular-payments";
import { useFinanceFeedback } from "@consumer-finance/web/components/ui/finance-feedback";
import { consumerFinanceObligationsApi } from "@consumer-finance/web/lib/api/consumer-finance-obligations-api";

export function FinanceRegularPaymentFutureAmount({
  botId,
  confirmation,
  locale,
  onClose,
  onApplied,
}: {
  botId: string;
  confirmation: ConsumerFinanceRegularPaymentConfirmation;
  locale: FinanceLocale;
  onClose: () => void;
  onApplied: (payment: ConsumerFinanceRegularPayment) => void;
}) {
  const t = financeRegularPaymentsCopy(locale);
  const { pushToast } = useFinanceFeedback();
  const apply = useMutation({
    mutationFn: () =>
      consumerFinanceObligationsApi.applyOccurrenceAmount(
        botId,
        confirmation.regularPayment.id,
        confirmation.occurrence.id,
        { expectedVersion: confirmation.regularPayment.version },
      ),
    onSuccess: (updated) => {
      onApplied(updated);
      pushToast(t.saved, "success");
      onClose();
    },
    onError: () => pushToast(t.actionError, "error"),
  });
  return (
    <Modal
      open
      onClose={onClose}
      closeLabel={t.close}
      loading={apply.isPending}
      title={t.applyAmountQuestion}
      footer={
        <div className="grid gap-2 sm:grid-cols-2">
          <Button
            variant="secondary"
            disabled={apply.isPending}
            onClick={onClose}
          >
            {t.noKeep}
          </Button>
          <Button loading={apply.isPending} disabled={apply.isPending} onClick={() => apply.mutate()}>
            {apply.isPending ? t.saving : t.yesApply}
          </Button>
        </div>
      }
    >
      <p className="text-sm text-neutral-300">{t.applyAmountQuestion}</p>
    </Modal>
  );
}
