"use client";

import { useFinanceFeedback } from "@consumer-finance/web/components/ui/finance-feedback";
import { financeInvestmentsCopy } from "@consumer-finance/web/components/i18n/investments";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { ConsumerFinanceInvestmentInput } from "@telegram-system/shared";
import { FinanceInvestmentEditor } from "@consumer-finance/web/components/investments/finance-investment-editor";
import type { FinanceLocale } from "@consumer-finance/web/components/i18n/core";
import { financeSaveErrorText } from "@consumer-finance/web/lib/api/finance-import-error";
import { consumerFinanceInvestmentsApi } from "@consumer-finance/web/lib/api/consumer-finance-investments-api";
import { consumerFinanceKeys } from "@consumer-finance/web/lib/query/consumer-finance-query-keys";
import { invalidateConsumerAssetDerivations } from "@consumer-finance/web/lib/cache/consumer-finance-assets-cache";

export function FinanceInvestmentCreateModal({
  botId,
  locale,
  defaultCurrency,
  onClose,
}: {
  botId: string;
  locale: FinanceLocale;
  defaultCurrency: string;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const { pushToast } = useFinanceFeedback();
  const t = financeInvestmentsCopy(locale);
  const save = useMutation({
    mutationFn: (input: ConsumerFinanceInvestmentInput) =>
      consumerFinanceInvestmentsApi.create(botId, input),
    onSuccess: () => {
      void client.invalidateQueries({
        queryKey: consumerFinanceKeys.investmentLists(botId),
      });
      invalidateConsumerAssetDerivations(client, botId);
      onClose();
      pushToast(t.saved, "success");
    },
    onError: (error) => pushToast(financeSaveErrorText(error, locale, t.saveError), "error"),
  });
  return (
    <FinanceInvestmentEditor
      open
      locale={locale}
      defaultCurrency={defaultCurrency}
      pending={save.isPending}
      onClose={onClose}
      onSubmit={(input) => save.mutate(input)}
    />
  );
}
