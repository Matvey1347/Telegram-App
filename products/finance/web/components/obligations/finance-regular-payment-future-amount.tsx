"use client";

import { useMutation } from "@tanstack/react-query";
import type {
  ConsumerFinanceRegularPayment,
  ConsumerFinanceRegularPaymentConfirmation,
} from "@telegram-system/shared";
import { Button, ErrorState, Modal } from "@consumer-finance/web/components/ui";
import type { FinanceLocale } from "@consumer-finance/web/components/i18n/core";
import { financeRegularPaymentsCopy } from "@consumer-finance/web/components/i18n/regular-payments";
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
      onClose();
    },
  });
  return (
    <Modal
      open
      onClose={apply.isPending ? () => undefined : onClose}
      closeLabel={t.close}
      title={t.applyAmountQuestion}
    >
      <p className="text-sm text-neutral-300">{t.applyAmountQuestion}</p>
      <div className="mt-4 grid gap-2 sm:grid-cols-2">
        <Button
          variant="secondary"
          disabled={apply.isPending}
          onClick={onClose}
        >
          {t.noKeep}
        </Button>
        <Button disabled={apply.isPending} onClick={() => apply.mutate()}>
          {t.yesApply}
        </Button>
      </div>
      {apply.isError ? (
        <div className="mt-3">
          <ErrorState text={t.actionError} />
        </div>
      ) : null}
    </Modal>
  );
}
