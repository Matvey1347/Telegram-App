import type {
  ConsumerFinanceApplyOccurrenceAmountInput,
  ConsumerFinanceDebt,
  ConsumerFinanceDebtInput,
  ConsumerFinanceDebtOffset,
  ConsumerFinanceDebtOffsetInput,
  ConsumerFinanceDebtPage,
  ConsumerFinanceDebtQuery,
  ConsumerFinanceDebtSettlement,
  ConsumerFinanceDebtSettlementInput,
  ConsumerFinanceSharedExpense,
  ConsumerFinanceRefundableExpenseInput,
  ConsumerFinanceRegularPayment,
  ConsumerFinanceRegularPaymentConfirmation,
  ConsumerFinanceRegularPaymentConfirmInput,
  ConsumerFinanceRegularPaymentInput,
  ConsumerFinanceRegularPaymentPage,
  ConsumerFinanceRegularPaymentQuery,
  ConsumerFinanceRegularPaymentRevisionPage,
} from "@telegram-system/shared";
import {
  consumerFinanceHttp,
  consumerFinanceRoot,
  consumerRequest,
} from "@consumer-finance/web/lib/api/consumer-finance-http";

export const consumerFinanceObligationsApi = {
  debts: async (botId: string, query: ConsumerFinanceDebtQuery) =>
    (
      await consumerFinanceHttp.get<ConsumerFinanceDebtPage>(
        `${consumerFinanceRoot(botId)}/debts`,
        consumerRequest({ params: query }),
      )
    ).data,
  createDebt: async (botId: string, input: ConsumerFinanceDebtInput) =>
    (
      await consumerFinanceHttp.post<ConsumerFinanceDebt>(
        `${consumerFinanceRoot(botId)}/debts`,
        input,
        consumerRequest(),
      )
    ).data,
  updateDebt: async (
    botId: string,
    id: string,
    input: ConsumerFinanceDebtInput,
  ) =>
    (
      await consumerFinanceHttp.patch<ConsumerFinanceDebt>(
        `${consumerFinanceRoot(botId)}/debts/${id}`,
        input,
        consumerRequest(),
      )
    ).data,
  deleteDebt: async (botId: string, id: string) =>
    (
      await consumerFinanceHttp.delete<{ deleted: true }>(
        `${consumerFinanceRoot(botId)}/debts/${id}`,
        consumerRequest(),
      )
    ).data,
  offsetDebt: async (
    botId: string,
    id: string,
    input: ConsumerFinanceDebtOffsetInput,
  ) =>
    (
      await consumerFinanceHttp.post<ConsumerFinanceDebtOffset>(
        `${consumerFinanceRoot(botId)}/debts/${id}/offset`,
        input,
        consumerRequest(),
      )
    ).data,
  settleDebt: async (
    botId: string,
    id: string,
    input: ConsumerFinanceDebtSettlementInput,
  ) =>
    (
      await consumerFinanceHttp.post<ConsumerFinanceDebtSettlement>(
        `${consumerFinanceRoot(botId)}/debts/${id}/settle`,
        input,
        consumerRequest(),
      )
    ).data,
  createSharedExpense: async (
    botId: string,
    input: ConsumerFinanceRefundableExpenseInput,
  ) =>
    (
      await consumerFinanceHttp.post<ConsumerFinanceSharedExpense>(
        `${consumerFinanceRoot(botId)}/debts/shared-expense`,
        input,
        consumerRequest(),
      )
    ).data,
  updateSharedExpense: async (
    botId: string,
    transactionId: string,
    input: ConsumerFinanceRefundableExpenseInput,
  ) => (
    await consumerFinanceHttp.patch<ConsumerFinanceSharedExpense>(
      `${consumerFinanceRoot(botId)}/debts/shared-expense/${transactionId}`,
      input,
      consumerRequest(),
    )
  ).data,
  deleteSharedExpenseTransaction: (botId: string, transactionId: string) =>
    consumerFinanceHttp.delete(
      `${consumerFinanceRoot(botId)}/debts/shared-expense/${transactionId}`,
      consumerRequest(),
    ),
  deleteSharedExpense: (botId: string, debtId: string, transactionId: string) =>
    consumerFinanceHttp.delete(
      `${consumerFinanceRoot(botId)}/debts/${debtId}/shared-expenses/${transactionId}`,
      consumerRequest(),
    ),
  regularPayments: async (
    botId: string,
    query: ConsumerFinanceRegularPaymentQuery,
  ) =>
    (
      await consumerFinanceHttp.get<ConsumerFinanceRegularPaymentPage>(
        `${consumerFinanceRoot(botId)}/regular-payments`,
        consumerRequest({ params: query }),
      )
    ).data,
  createRegularPayment: async (
    botId: string,
    input: ConsumerFinanceRegularPaymentInput,
  ) =>
    (
      await consumerFinanceHttp.post<ConsumerFinanceRegularPayment>(
        `${consumerFinanceRoot(botId)}/regular-payments`,
        input,
        consumerRequest(),
      )
    ).data,
  updateRegularPayment: async (
    botId: string,
    id: string,
    input: ConsumerFinanceRegularPaymentInput,
  ) =>
    (
      await consumerFinanceHttp.patch<ConsumerFinanceRegularPayment>(
        `${consumerFinanceRoot(botId)}/regular-payments/${id}`,
        input,
        consumerRequest(),
      )
    ).data,
  pauseRegularPayment: (botId: string, id: string) =>
    regularStatusAction(botId, id, "pause"),
  resumeRegularPayment: (botId: string, id: string) =>
    regularStatusAction(botId, id, "resume"),
  cancelRegularPayment: (botId: string, id: string) =>
    regularStatusAction(botId, id, "cancel"),
  confirmRegularPayment: async (
    botId: string,
    id: string,
    input: ConsumerFinanceRegularPaymentConfirmInput,
  ) =>
    (
      await consumerFinanceHttp.post<ConsumerFinanceRegularPaymentConfirmation>(
        `${consumerFinanceRoot(botId)}/regular-payments/${id}/confirm`,
        input,
        consumerRequest(),
      )
    ).data,
  regularPaymentRevisions: async (
    botId: string,
    id: string,
    query: { cursor?: string; limit?: number },
  ) =>
    (
      await consumerFinanceHttp.get<ConsumerFinanceRegularPaymentRevisionPage>(
        `${consumerFinanceRoot(botId)}/regular-payments/${id}/revisions`,
        consumerRequest({ params: query }),
      )
    ).data,
  applyOccurrenceAmount: async (
    botId: string,
    id: string,
    occurrenceId: string,
    input: ConsumerFinanceApplyOccurrenceAmountInput,
  ) =>
    (
      await consumerFinanceHttp.post<ConsumerFinanceRegularPayment>(
        `${consumerFinanceRoot(botId)}/regular-payments/${id}/occurrences/${occurrenceId}/apply-amount`,
        input,
        consumerRequest(),
      )
    ).data,
};

async function regularStatusAction(
  botId: string,
  id: string,
  action: "pause" | "resume" | "cancel",
) {
  return (
    await consumerFinanceHttp.post<ConsumerFinanceRegularPayment>(
      `${consumerFinanceRoot(botId)}/regular-payments/${id}/${action}`,
      {},
      consumerRequest(),
    )
  ).data;
}
